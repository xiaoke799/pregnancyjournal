/**
 * Web 访问免责声明（唯一真源）
 *
 * 前端不再保存第二份文案：登录页底部短提示与设置页完整声明都由公开的
 * `GET /api/v1/web-auth/disclaimer` 读取，避免「页面写的和版本化的不是一份」。
 *
 * 【版本规则】改文案必须同时改 DISCLAIMER_VERSION；已记录的同意义务版本不一致时，
 * 再次开启公网反代模式必须重新勾选确认（服务端强制，见 services/web-access.js）。
 */
const DISCLAIMER_VERSION = '2026-12-26-v1';
const DISCLAIMER_TITLE = '孕程记 Web 访问免责声明与隐私说明';

const DISCLAIMER_SECTIONS = [
  {
    title: '1. 适用范围与同意',
    paragraphs: [
      '孕程记是一款本地优先的家庭孕期记录工具。启用 Web 访问（尤其是公网反代模式）前，请确认你已阅读并同意本声明。若不同意，请不要开启该能力。',
    ],
  },
  {
    title: '2. 公网访问由你自行配置并承担运维责任',
    paragraphs: [
      '应用只提供 Web 访问开关、访问密码鉴权、会话管理与会话级请求校验等软件内安全能力，不提供公网穿透、DDNS、域名、HTTPS 证书、反向代理、WAF 或防火墙配置。',
      '公网 HTTPS 反向代理、域名解析、端口暴露范围、证书续期与访问来源限制均由你自行配置并负责。请勿将明文 HTTP 端口直接暴露到公网；反代应只转发到受控的本机端口，并正确设置可信代理来源。',
    ],
  },
  {
    title: '3. 敏感数据与风险提示',
    paragraphs: [
      '孕期记录、产检报告、日记、照片与视频属于敏感个人信息。开启公网访问后，因访问密码泄露、弱口令、暴力破解、设备遗失、恶意软件、中间人攻击、运营商或反向代理配置不当、服务中断、数据损坏或备份缺失造成的风险与损失，由你自行评估并承担。',
      '建议为家庭访问设置足够长且不复用的密码，不在公共设备保持登录，定期检查并踢出不再使用的会话，并保留一份离线备份。',
    ],
  },
  {
    title: '4. 数据存储与零上云',
    paragraphs: [
      '本应用不会把记录、照片、报告或访问密码上传到开发者服务器或第三方云服务；数据保存在你的飞牛 NAS 本地存储中，访问密码仅保存为加盐哈希，登录会话令牌在服务端仅保存哈希摘要（Cookie 原文不落盘）。',
      '启用你自己的公网反代后，数据会在你的浏览器、你的反向代理与 NAS 之间经网络传输；该传输链路的配置与日志由你自行管理。',
    ],
  },
  {
    title: '5. 医疗健康免责',
    paragraphs: [
      '应用中的孕周、体重、血压、胎动、宫缩、产检安排、饮食与用药提醒等内容仅用于家庭记录与参考，不构成医疗诊断、治疗建议或处方，也不能替代专业医护人员的判断。',
      '如出现腹痛、出血、胎动异常、持续宫缩、剧烈头痛、视物模糊等不适或任何紧急情况，请立即就医并遵医嘱。',
    ],
  },
  {
    title: '6. 开源软件与责任限制',
    paragraphs: [
      '本应用按「现状」提供，开发者不保证服务不中断、无错误或完全满足你的特定用途。在适用法律允许的最大范围内，开发者不对因使用或无法使用本应用产生的间接、附带或后果性损失承担责任；法律强制规定的责任除外。',
    ],
  },
  {
    title: '7. 版本与变更',
    paragraphs: [
      `当前声明版本：${DISCLAIMER_VERSION}。声明内容发生重要变更时，应用会要求管理员在再次开启或继续使用公网反代模式前重新阅读并确认。`,
    ],
  },
];

const DISCLAIMER_SHORT = '仅用于家庭孕期记录与参考，不构成医疗建议；公网 HTTPS 反代、域名与防火墙由你自行配置并承担风险。紧急情况请立即就医。';

function getDisclaimer() {
  return {
    version: DISCLAIMER_VERSION,
    title: DISCLAIMER_TITLE,
    short: DISCLAIMER_SHORT,
    sections: DISCLAIMER_SECTIONS,
  };
}

/** 给登录页/状态接口的轻量摘要（不携带整篇正文）。 */
function getDisclaimerSummary() {
  return { version: DISCLAIMER_VERSION, title: DISCLAIMER_TITLE, short: DISCLAIMER_SHORT };
}

module.exports = {
  DISCLAIMER_VERSION,
  DISCLAIMER_TITLE,
  DISCLAIMER_SHORT,
  getDisclaimer,
  getDisclaimerSummary,
};