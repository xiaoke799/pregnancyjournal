'use strict';
/**
 * 出站地址守卫 —— 「地址由用户填、请求由服务端发起」的统一判据。
 *
 * 【为什么单独抽出来（2026-12-22 第 118 轮，自定义推送渠道）】
 * 这类场景一共三处：Bark、以及本次新增的「自定义 API」多条出口。
 * 判据（回环 / 私网 / 链路本地 / 云元数据）只要有一处抄漏一个网段，
 * 那一条出口就成了打内网的跳板，而且**不会有任何报错**——请求照样 200。
 * 所以判定只写一份，谁要放宽就显式传 allowPrivate，不许各写各的。
 *
 * 【2026-12-22 第 119 轮：IPv6 的真实解析】
 * 初版对 IPv6 只做了两个字符串前缀判断（`f[cd]xx:` 与 `startsWith('fe80:')`），
 * 探针实测三处错：
 *   · 漏拦：`http://[::ffff:127.0.0.1]/`（WHATWG URL 归一成 `[::ffff:7f00:1]`）、
 *     `[::ffff:10.0.0.1]`、`[::ffff:169.254.169.254]`、NAT64 `[64:ff9b::7f00:1]`、
 *     6to4 `[2002:7f00:1::]`、链路本地的 `[febf::1]` / `[fe90::1]`（fe80::/10 不止 fe80: 一个前缀）
 *     —— 内嵌的 IPv4 在双栈 socket 上就是真连内网，保存时却判「允许」。
 *   · 误杀：`fcm.googleapis.com`、`fd.example.com` 这类 **以 fc/fd 开头的域名**
 *     被 `startsWith('fc')` 当成 IPv6 内网直接拒掉。
 * 现在：带冒号的一律按 IPv6 字面量真解析成 8 组（支持 `::` 压缩与末尾点分 IPv4），
 * 内嵌 IPv4 的形态（mapped / translated / compatible / NAT64 / 6to4）先取出 IPv4 再走同一套
 * `classifyV4`；其余只放行全球单播 2000::/3（fc00::/7、fe80::/10、fec0::/10、ff00::/8 等全拒）；
 * 不带冒号的域名不再参与 IPv6 判断。
 *
 * 不负责：协议、端口、路径。只看 hostname；也不解析 DNS（保存时判的是主机名，
 * 域名解析到内网的情况见 docs/push-custom-channels.md「已知边界」）。
 */

/** 纯数字且四段 → 当 IPv4 处理；否则返回 null（域名 / IPv6 字面量） */
function parseIPv4(hostname) {
  const m = String(hostname || '').match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!m) return null;
  const parts = m.slice(1).map(Number);
  if (parts.some((n) => n > 255)) return null;
  return parts;
}

/**
 * 把 IPv6 字面量解析成 8 个 16 位整数。
 * 支持 `::` 压缩、方括号、`%zone`、末尾点分 IPv4（`::ffff:127.0.0.1`）。
 * 不是合法 IPv6 返回 null。
 */
function parseIPv6(input) {
  let s = String(input || '').trim().toLowerCase();
  if (s.startsWith('[') && s.endsWith(']')) s = s.slice(1, -1);
  if (!s.includes(':')) return null;
  const pct = s.indexOf('%');           // 链接本地可能带 zone（fe80::1%eth0）
  if (pct >= 0) s = s.slice(0, pct);

  // 末尾点分 IPv4 → 两组 hex（`::ffff:127.0.0.1` 与 `::ffff:7f00:1` 归一成同一种形态）
  const lastColon = s.lastIndexOf(':');
  const tail = s.slice(lastColon + 1);
  if (tail.includes('.')) {
    const v4 = parseIPv4(tail);
    if (!v4) return null;
    s = s.slice(0, lastColon + 1)
      + ((v4[0] << 8) | v4[1]).toString(16) + ':' + ((v4[2] << 8) | v4[3]).toString(16);
  }

  const toGroups = (part) => (part === '' ? [] : part.split(':').map((g) => (/^[0-9a-f]{1,4}$/.test(g) ? parseInt(g, 16) : NaN)));
  const halves = s.split('::');
  if (halves.length > 2) return null;
  if (halves.length === 2) {
    const head = toGroups(halves[0]);
    const rest = toGroups(halves[1]);
    if (head.some(Number.isNaN) || rest.some(Number.isNaN)) return null;
    const fill = 8 - head.length - rest.length;
    if (fill < 1) return null;
    return [...head, ...new Array(fill).fill(0), ...rest];
  }
  const g = toGroups(s);
  if (g.length !== 8 || g.some(Number.isNaN)) return null;
  return g;
}

/** IPv4 四段 → 分类（IPv4 字面量与 IPv6 内嵌的 IPv4 共用同一套判据） */
function classifyV4(v4) {
  const [a, b] = v4;
  // 云厂商元数据服务固定在这个地址：即使调用方允许私网，也**永不放行**
  if (a === 169 && b === 254 && v4[2] === 169 && v4[3] === 254) return { blocked: true, kind: 'metadata' };
  if (a === 127 || a === 0) return { blocked: true, kind: 'loopback' };
  if (a === 10) return { blocked: true, kind: 'private' };
  if (a === 172 && b >= 16 && b <= 31) return { blocked: true, kind: 'private' };
  if (a === 192 && b === 168) return { blocked: true, kind: 'private' };
  if (a === 100 && b >= 64 && b <= 127) return { blocked: true, kind: 'private' }; // CGNAT
  if (a === 169 && b === 254) return { blocked: true, kind: 'linklocal' };
  return { blocked: false, kind: '' };
}

/**
 * IPv6 八组里若内嵌了 IPv4，取出那个 IPv4（否则 null）。
 * 覆盖：::ffff:a.b.c.d（mapped）、::ffff:0:a.b.c.d（translated）、::a.b.c.d（compatible，已弃用但仍有实现）、
 *      64:ff9b::a.b.c.d（NAT64 知名前缀）、2002:a.b.c.d::（6to4，嵌入在第 2、3 组）。
 */
function embeddedV4(g) {
  const zeros = (from, to) => g.slice(from, to).every((x) => x === 0);
  if (zeros(0, 5) && g[5] === 0xffff) return [g[6] >> 8, g[6] & 0xff, g[7] >> 8, g[7] & 0xff];          // ::ffff:0:0/96
  if (zeros(0, 4) && g[4] === 0xffff && g[5] === 0) return [g[6] >> 8, g[6] & 0xff, g[7] >> 8, g[7] & 0xff]; // ::ffff:0:0:0/96
  if (zeros(0, 6)) return [g[6] >> 8, g[6] & 0xff, g[7] >> 8, g[7] & 0xff];                              // ::/96
  if (g[0] === 0x64 && g[1] === 0xff9b && zeros(2, 6)) return [g[6] >> 8, g[6] & 0xff, g[7] >> 8, g[7] & 0xff]; // 64:ff9b::/96
  if (g[0] === 0x2002) return [g[1] >> 8, g[1] & 0xff, g[2] >> 8, g[2] & 0xff];                          // 2002::/16
  return null;
}

/**
 * 判定一个 hostname 属于哪类「不该随便打」的地址。
 * @returns {{blocked:boolean, kind:string}} kind: '' | loopback | private | linklocal | metadata | ipv6local | invalid
 */
function classifyHost(hostname) {
  const host = String(hostname || '').trim().toLowerCase().replace(/\.$/, '').replace(/^\[|\]$/g, '');
  if (!host) return { blocked: true, kind: 'loopback' };

  if (host === 'localhost' || host.endsWith('.localhost')) return { blocked: true, kind: 'loopback' };

  const v4 = parseIPv4(host);
  if (v4) return classifyV4(v4);

  // 带冒号 = IPv6 字面量（域名不可能含冒号）。只有这一类才进 IPv6 分支：
  // 旧版 `startsWith('fc')` 会把 fcm.googleapis.com 这样的域名误杀。
  if (host.includes(':')) {
    const g = parseIPv6(host);
    if (!g) return { blocked: true, kind: 'invalid' };

    // :: 与 ::1
    if (g.every((x) => x === 0) || (g.slice(0, 7).every((x) => x === 0) && g[7] === 1)) {
      return { blocked: true, kind: 'loopback' };
    }
    // 内嵌 IPv4 的形态：按内嵌的 IPv4 重判（::ffff:169.254.169.254 仍要判成 metadata）
    const emb = embeddedV4(g);
    if (emb) return classifyV4(emb);
    // 64:ff9b:1::/48 = 本地 NAT64 用途（非全球单播）
    if (g[0] === 0x64 && g[1] === 0xff9b) return { blocked: true, kind: 'ipv6local' };
    // Teredo（2001:0::/32）：隧道里藏 IPv4，推送出口用不到，保守拒掉
    if (g[0] === 0x2001 && g[1] === 0) return { blocked: true, kind: 'ipv6local' };
    // 只放行全球单播 2000::/3：fc00::/7（ULA）、fe80::/10（链路本地，含 fe90::–febf::）、
    // fec0::/10（旧站点本地）、ff00::/8（组播）以及未分配段全部落到拒绝
    if ((g[0] & 0xe000) !== 0x2000) return { blocked: true, kind: 'ipv6local' };
    return { blocked: false, kind: '' };
  }

  return { blocked: false, kind: '' };
}

/** 人话原因（给用户看的那一句） */
function hostReason(kind) {
  switch (kind) {
    case 'loopback': return '不能是 NAS 本机地址（127.0.0.1 / localhost / 0.0.0.0）';
    case 'metadata': return '不能指向云厂商元数据地址（169.254.169.254）';
    case 'linklocal': return '不能是链路本地地址（169.254.x.x）';
    case 'ipv6local': return '不能是 IPv6 内网地址（fc00::/7、fe80::/10）';
    case 'invalid': return '不是合法的 IPv6 地址';
    case 'private': return '是内网地址';
    default: return '';
  }
}

/**
 * 是否允许访问这个 host。
 * @param {string} hostname
 * @param {{allowPrivate?:boolean}} [opts] allowPrivate=true 时放行私网/回环（用户自家 NAS、Home Assistant 等）
 */
function isAllowedHost(hostname, opts = {}) {
  const v = classifyHost(hostname);
  if (!v.blocked) return { allowed: true, kind: '' };
  // 元数据地址与非法地址：任何情况下都不放行
  if (v.kind === 'metadata' || v.kind === 'invalid') return { allowed: false, kind: v.kind };
  if (opts.allowPrivate) return { allowed: true, kind: v.kind, relaxed: true };
  return { allowed: false, kind: v.kind };
}

module.exports = { parseIPv4, parseIPv6, classifyHost, hostReason, isAllowedHost };