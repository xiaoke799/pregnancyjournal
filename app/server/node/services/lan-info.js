/**
 * 局域网信息（2026-12-13）
 *
 * 【为什么需要】手机端原来只能"手输一个地址"。实际情况是：
 *   · 在家连 Wi-Fi 时，NAS 的局域网 IP 又快又稳，但它不一定是 192.168.1.13；
 *   · 出了门走 Tailscale，地址变成 100.x；
 *   · 路由重启 / DHCP 换租约，IP 会变；用户既记不住也不该记。
 * 服务端是唯一知道"自己现在有哪些地址"的一方，所以由它把地址清单交给客户端，
 * 让客户端按「同一 Wi-Fi 优先走局域网、否则走组网」的顺序去试，而不是让用户输。
 *
 * 【怎么判断哪个是局域网】按网段分：
 *   · 10/8、192.168/16、172.16-31/12、169.254/16 ⇒ lan
 *   · 100.64/10 ⇒ tailnet（Tailscale 等组网用的 CGNAT 段）
 *   · 其余（公网/其他）⇒ 不列出
 * 名字上排掉容器/虚拟网卡：docker / br- / veth / cni / flannel / virbr / vmnet / vEthernet。
 * 那些地址手机连不上，列出来只会让客户端多试几次、每次都超时。
 * 这条「按网卡名过滤」只对 lan 生效；tailnet（100.64/10）不看网卡名 ——
 * Tailscale 的隧道网卡本身就叫 tailscale0（Linux）/ Tailscale（Windows），
 * 把名字过滤套在 tailnet 上等于把唯一能自动下发的组网地址删光（P3-20）。
 *
 * ⚠️ 地址会变（DHCP、换网卡、开 VPN），所以有 10 秒缓存，不永久记住。
 */

const os = require('os');

const CACHE_MS = 10 * 1000;
let _cache = null;
let _cacheAt = 0;

// 容器/虚拟网卡：名字里**含**这些片段的不进 lan（只过滤 lan，见 snapshot() 里的说明）。
// 注意是"含"不是"以…开头"：Windows 上网卡名是「VMware Network Adapter VMnet8」
// 「vEthernet (WSL (Hyper-V firewall))」这种，按开头匹配就漏了 —— 真机上漏过一次，
// 手机拿到 192.168.116.1（VMware NAT）去连，每次都先白等几秒超时。
// ⚠️ 2026-12-23：原来写的是 `\bcni\b` / `\bzt\b`，这两处「单词边界」匹配不到真实网卡名 ——
// CNI 的网桥叫 cni0（cni 后面紧跟数字 0，没有边界），ZeroTier 的网卡在 Linux 上叫
// zt + 8 位（ztabcdef12 / zthnhhqofq）、Windows 上叫「ZeroTier One [网络ID]」。它们拿的是
// 10.x/172.x，会被当成 lan 候选混进配对响应、/sync/state 和 UDP 发现里 —— 手机（只装了内置
// Tailscale，不在这个 ZeroTier/CNI 网络里）去连只会白等超时，蜂窝下又多一条 3~8s 尾巴。
const VIRTUAL_NAME = /(docker|br-|veth|cni|flannel|virbr|vmnet|vboxnet|vmware|virtualbox|hyper-v|vethernet|wsl|zerotier|(^|[^a-z0-9])zt[a-z0-9]{6,}|\btun\d|\btap\d|tailscale|loopback)/i;

function _classify(ip) {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(String(ip || ''));
  if (!m) return null;
  const a = Number(m[1]);
  const b = Number(m[2]);
  if (m.slice(1).some((x) => Number(x) > 255)) return null;
  if (a === 100 && b >= 64 && b <= 127) return 'tailnet';
  if (a === 10 || a === 192 && b === 168 || a === 172 && b >= 16 && b <= 31 || a === 169 && b === 254) {
    return 'lan';
  }
  return null;
}

/**
 * @returns {{ lan: string[], tailnet: string[], hostname: string }}
 *   地址已去重、已排序（lan 里 192.168 排前面，家宽最常见）
 */
function snapshot() {
  const now = Date.now();
  if (_cache && now - _cacheAt < CACHE_MS) return _cache;

  const lan = [];
  const tailnet = [];
  let ifaces = {};
  try {
    ifaces = os.networkInterfaces() || {};
  } catch (e) {
    ifaces = {};
  }
  for (const [name, list] of Object.entries(ifaces)) {
    const virtual = VIRTUAL_NAME.test(name);
    for (const info of list || []) {
      // Node 18+ 的 family 是数字 4；老版本是字符串 'IPv4'。两种都认。
      const isV4 = info.family === 4 || info.family === 'IPv4';
      if (!isV4 || info.internal) continue;
      const kind = _classify(info.address);
      if (kind === 'lan') {
        // 容器/虚拟网卡的名字过滤只在这里生效：它们拿的是 10/172/192 段，手机连不上。
        if (virtual) continue;
        // 169.254/16 = 系统自己编的地址（没拿到 DHCP）。留着只会让客户端去连一个
        // 谁都不在的网段；来源判定那边仍然放行这个网段，只是不作为"可连地址"推荐。
        if (/^169\.254\./.test(info.address)) continue;
        lan.push(info.address);
      } else if (kind === 'tailnet') {
        // 组网地址不看网卡名：tailscale0 / Tailscale 正是隧道网卡自己。
        // 以前把 VIRTUAL_NAME 套在循环最外层，Linux NAS 上 tailnet 永远是 []，
        // 安卓 Endpoints 拿不到可自愈的 100.x 地址（P3-20）。
        tailnet.push(info.address);
      }
    }
  }
  const uniq = (arr) => [...new Set(arr)].sort((x, y) => {
    // 192.168.x 优先（家庭/小型办公最常见），其余保持字典序
    const ax = x.startsWith('192.168.') ? 0 : 1;
    const ay = y.startsWith('192.168.') ? 0 : 1;
    return ax - ay || x.localeCompare(y);
  });

  _cache = { lan: uniq(lan), tailnet: uniq(tailnet), hostname: os.hostname() || '' };
  _cacheAt = now;
  return _cache;
}

/**
 * 把地址清单按"和调用方同网段优先"重排。
 *
 * 为什么需要：一台机器可能同时有好几个内网地址（多网卡、软路由、家庭有 2.4G/5G 两个网段），
 * 只有跟对方同段的那一个才是走得通的。客户端只能挨个试，第一次试错就要白等一次超时。
 * 服务端看得见请求来源 IP，所以替它排好序：同 /24 的放最前面。
 *
 * @param {string[]} list
 * @param {string} sourceIp 请求来源（可能是 100.x 组网地址，那就排不出同段，原序返回）
 */
function orderForSource(list, sourceIp) {
  const src = String(sourceIp || '').replace(/^::ffff:/, '');
  const m = /^(\d{1,3}\.\d{1,3}\.\d{1,3})\.\d{1,3}$/.exec(src);
  if (!m || !Array.isArray(list) || list.length < 2) return list || [];
  const prefix = m[1] + '.';
  return [...list].sort((a, b) => {
    const ax = a.startsWith(prefix) ? 0 : 1;
    const bx = b.startsWith(prefix) ? 0 : 1;
    return ax - bx;
  });
}

/**
 * 这个来源更适合走哪条路？给客户端一个明确的默认值，别让它猜。
 * @returns {'lan'|'tailnet'|null}
 */
function preferredForSource(sourceIp) {
  const src = String(sourceIp || '').replace(/^::ffff:/, '');
  const kind = _classify(src);
  if (kind === 'tailnet') return 'tailnet';
  if (kind === 'lan') return /^169\.254\./.test(src) ? null : 'lan';
  // 本机回环（127.x / ::1）没有"来源网段"可判，只能按本机现在**真的有**哪些可下发地址来给：
  // 以前固定回 'lan'，可本机一个局域网地址都没有（只装了 Tailscale / 网卡全被 VIRTUAL_NAME 滤掉）时
  // `lan` 清单是空的 ⇒ preferred 指向一条不存在的路，客户端照它选路只能拿到空清单、得自己兜底（P3-50）。
  if (/^127\./.test(src) || src === '::1' || src === 'localhost') {
    const s = snapshot();
    if (s.lan.length) return 'lan';
    if (s.tailnet.length) return 'tailnet';
    return null;
  }
  return null;
}

/** 按设备端口拼出可直连的基地址（客户端拿去替换自己保存的 baseUrl） */
function urls(port, sourceIp) {
  const p = Number(port) || 0;
  if (!p) return { lan: [], tailnet: [] };
  const s = snapshot();
  const lan = orderForSource(s.lan, sourceIp);
  return {
    lan: lan.map((ip) => `http://${ip}:${p}`),
    tailnet: s.tailnet.map((ip) => `http://${ip}:${p}`),
  };
}

module.exports = { snapshot, urls, orderForSource, preferredForSource, _classify };