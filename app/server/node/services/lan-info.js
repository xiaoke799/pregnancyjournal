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
 *
 * ⚠️ 地址会变（DHCP、换网卡、开 VPN），所以有 10 秒缓存，不永久记住。
 */

const os = require('os');

const CACHE_MS = 10 * 1000;
let _cache = null;
let _cacheAt = 0;

// 容器/虚拟网卡：名字命中这些前缀的一律不列
const VIRTUAL_NAME = /^(docker|br-|veth|cni|flannel|virbr|vmnet|vboxnet|zt|tun|tap|lo\b|Loopback)/i;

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
    if (VIRTUAL_NAME.test(name)) continue;
    for (const info of list || []) {
      // Node 18+ 的 family 是数字 4；老版本是字符串 'IPv4'。两种都认。
      const isV4 = info.family === 4 || info.family === 'IPv4';
      if (!isV4 || info.internal) continue;
      const kind = _classify(info.address);
      if (kind === 'lan') lan.push(info.address);
      else if (kind === 'tailnet') tailnet.push(info.address);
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

/** 按设备端口拼出可直连的基地址（客户端拿去替换自己保存的 baseUrl） */
function urls(port) {
  const p = Number(port) || 0;
  if (!p) return { lan: [], tailnet: [] };
  const s = snapshot();
  return {
    lan: s.lan.map((ip) => `http://${ip}:${p}`),
    tailnet: s.tailnet.map((ip) => `http://${ip}:${p}`),
  };
}

module.exports = { snapshot, urls, _classify };