// Package pjts runs a Tailscale tsnet node inside the app process (userspace networking,
// no VpnService). The app then points its HTTP client at the local SOCKS5 port it exposes.
//
// Note: exported doc comments are copied into generated Java, and Windows javac defaults to
// GBK, so keep them ASCII. Non-exported comments may be anything.
package pjts

import (
	"bufio"
	"context"
	"fmt"
	"io"
	"net"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"time"

	"tailscale.com/tsnet"
)

const (
	// probeIntervalUp 是"一切正常"时的自检间隔：既够快发现断线，又不至于一直打 NAS。
	probeIntervalUp = 30 * time.Second
	// 已经探不通时改成 5 秒一次，网络回来的瞬间就能发现，用户不用等半分钟。
	probeIntervalDown = 5 * time.Second
	// 连续失败这么多次才算"真的掉线"（单次抖动不改状态，免得上层白补一次同步）。
	probeFailsDegrade = 2
	// 连续失败这么多次就重建 tsnet 节点：magicsock 偶尔会卡在死掉的 endpoint 上，
	// 自己不会恢复，只能重来一遍（登录态在 stateDir 里，重建不用重新扫码）。
	probeFailsRestart = 8
	// upTimeout 是一次 srv.Up 最多等多久。以前是 3 分钟，首登用户去 Tailscale 注册 + 开
	// GitHub/Google 授权很容易超过 3 分钟（P3-91 真机：6m41s 才点 Connect device），
	// 超时后 upLoop 直接 return 且不再重试，只能杀 App 重来。现在放宽到 30 分钟，
	// 期间 tsnet 自己反复打印同一个登录 URL，用户什么时候授权完都能立刻 Running。
	upTimeout = 30 * time.Minute
	// Up 真失败（断网 / 控制面不可达 / 超时）后，用全新 Server 重试的退避：5s 起步翻倍，封顶 60s。
	upRetryBase = 5 * time.Second
	upRetryMax  = 60 * time.Second
)

// prepare makes sure tsnet has somewhere to write: on Android there is no /tmp and
// no $HOME/.cache, so logpolicy would panic("no safe place found to store log state").
func prepare(stateDir string) {
	logs := filepath.Join(stateDir, "logs")
	tmp := filepath.Join(stateDir, "tmp")
	if err := os.MkdirAll(logs, 0o700); err == nil {
		os.Setenv("TS_LOGS_DIR", logs)
	}
	if err := os.MkdirAll(tmp, 0o700); err == nil {
		os.Setenv("TMPDIR", tmp)
	}
}

// diag records what plain Go networking can do from inside the app; Android apps
// have no resolv.conf, so this is the first thing to check when tsnet hangs.
func (n *Node) diag() {
	go func() {
		addrs, err := net.LookupHost("controlplane.tailscale.com")
		n.trace("diag dns controlplane: %v addrs=%v", err, addrs)
		c, err := net.DialTimeout("tcp", "controlplane.tailscale.com:443", 10*time.Second)
		if err != nil {
			n.trace("diag dial controlplane: %v", err)
		} else {
			n.trace("diag dial controlplane: ok %v", c.RemoteAddr())
			_ = c.Close()
		}
		hosts, err := os.ReadFile("/etc/resolv.conf")
		n.trace("diag resolv.conf err=%v content=%q", err, string(hosts))
	}()
}

// serveSocks runs a plain (no-auth) SOCKS5 server on loopback so the Kotlin side can
// use java.net.Proxy.Type.SOCKS with no credentials: tsnet's own Loopback() requires
// username/password auth, which java.net.Proxy cannot express.
//
// The listener is created once in Start and survives node restarts (the SOCKS port the
// Kotlin side cached never goes stale).
func (n *Node) serveSocks(ln net.Listener) {
	for {
		c, err := ln.Accept()
		if err != nil {
			return
		}
		go n.socksConn(c)
	}
}

func (n *Node) socksConn(c net.Conn) {
	defer c.Close()
	_ = c.SetDeadline(time.Now().Add(30 * time.Second))
	br := bufio.NewReader(c)

	hdr := make([]byte, 2)
	if _, err := io.ReadFull(br, hdr); err != nil || hdr[0] != 5 {
		return
	}
	methods := make([]byte, int(hdr[1]))
	if _, err := io.ReadFull(br, methods); err != nil {
		return
	}
	if _, err := c.Write([]byte{5, 0}); err != nil {
		return
	}

	req := make([]byte, 4)
	if _, err := io.ReadFull(br, req); err != nil || req[0] != 5 || req[1] != 1 {
		return
	}
	var host string
	switch req[3] {
	case 1:
		b := make([]byte, 4)
		if _, err := io.ReadFull(br, b); err != nil {
			return
		}
		host = net.IP(b).String()
	case 4:
		b := make([]byte, 16)
		if _, err := io.ReadFull(br, b); err != nil {
			return
		}
		host = net.IP(b).String()
	case 3:
		l := make([]byte, 1)
		if _, err := io.ReadFull(br, l); err != nil {
			return
		}
		b := make([]byte, int(l[0]))
		if _, err := io.ReadFull(br, b); err != nil {
			return
		}
		host = string(b)
	default:
		return
	}
	pb := make([]byte, 2)
	if _, err := io.ReadFull(br, pb); err != nil {
		return
	}
	addr := net.JoinHostPort(host, strconv.Itoa(int(pb[0])<<8|int(pb[1])))

	srv := n.upServer()
	if srv == nil {
		n.trace("socks connect %s failed: node not running", addr)
		_, _ = c.Write([]byte{5, 1, 0, 1, 0, 0, 0, 0, 0, 0})
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	out, err := srv.Dial(ctx, "tcp", addr)
	if err != nil {
		n.trace("socks connect %s failed: %v", addr, err)
		_, _ = c.Write([]byte{5, 1, 0, 1, 0, 0, 0, 0, 0, 0})
		return
	}
	defer out.Close()
	if _, err := c.Write([]byte{5, 0, 0, 1, 0, 0, 0, 0, 0, 0}); err != nil {
		return
	}
	_ = c.SetDeadline(time.Time{})
	go func() { _, _ = io.Copy(out, br) }()
	_, _ = io.Copy(c, out)
}

// socksConnectReq builds the CONNECT request body for host (IPv4, IPv6 or a domain
// name — tailnet MagicDNS names are sent as ATYP=3 and resolved on the tsnet side).
func socksConnectReq(host string, port int) []byte {
	req := []byte{5, 1, 0}
	if ip := net.ParseIP(host); ip != nil {
		if v4 := ip.To4(); v4 != nil {
			req = append(req, 1, v4[0], v4[1], v4[2], v4[3])
		} else {
			req = append(req, 4)
			req = append(req, ip.To16()...)
		}
	} else {
		req = append(req, 3, byte(len(host)))
		req = append(req, []byte(host)...)
	}
	return append(req, byte(port>>8), byte(port&0xff))
}

// probeTarget returns the host:port the self-check dials through the local SOCKS port.
// When no target has been set yet (no tailnet NAS address known), it returns ("", 0):
// the self-check is then skipped — never dial a hard-coded NAS address (P3-108).
func (n *Node) probeTarget() (string, int) {
	n.mu.Lock()
	defer n.mu.Unlock()
	if n.probeHost == "" {
		return "", 0
	}
	return n.probeHost, n.probePort
}

// hasProbeTarget reports whether a self-check target is configured at all.
func (n *Node) hasProbeTarget() bool {
	host, port := n.probeTarget()
	return host != "" && port > 0
}

// probeOnce does a minimal SOCKS5 CONNECT to the NAS device port through our own
// listener — i.e. exactly the path every app request takes. It returns true when the
// tailnet is really reachable, not merely when tsnet says "connected".
func (n *Node) probeOnce() bool {
	n.mu.Lock()
	socks := n.socks
	n.mu.Unlock()
	if socks == "" {
		return false
	}
	host, port := n.probeTarget()
	if host == "" || port <= 0 {
		return false
	}
	c, err := net.DialTimeout("tcp", socks, 4*time.Second)
	if err != nil {
		return false
	}
	defer c.Close()
	_ = c.SetDeadline(time.Now().Add(8 * time.Second))
	if _, err := c.Write([]byte{5, 1, 0}); err != nil {
		return false
	}
	buf := make([]byte, 2)
	if _, err := c.Read(buf); err != nil || buf[0] != 5 || buf[1] != 0 {
		return false
	}
	if _, err := c.Write(socksConnectReq(host, port)); err != nil {
		return false
	}
	reply := make([]byte, 4)
	if _, err := c.Read(reply); err != nil {
		return false
	}
	return reply[1] == 0
}

// trace appends one line to <stateDir>/tsnet.log so the app side can read the
// story without logcat (and so field reports are reproducible).
var traceMu sync.Mutex

func (n *Node) trace(format string, args ...any) {
	n.mu.Lock()
	dir := n.stateDir
	n.mu.Unlock()
	if dir == "" {
		return
	}
	line := time.Now().Format("15:04:05.000") + " " + fmt.Sprintf(format, args...) + "\n"
	traceMu.Lock()
	defer traceMu.Unlock()
	f, err := os.OpenFile(filepath.Join(dir, "tsnet.log"), os.O_CREATE|os.O_WRONLY|os.O_APPEND, 0o600)
	if err != nil {
		return
	}
	_, _ = f.WriteString(line)
	_ = f.Close()
}

// Node is an in-process tailnet node.
type Node struct {
	mu         sync.Mutex
	srv        *tsnet.Server
	ln         net.Listener
	stateDir   string
	hostname   string
	authKey    string
	authURL    string
	status     string
	lastErr    string
	socks      string
	started    bool
	stopping   bool
	gen        int
	upFails    int
	probeFails int
	probeHost  string
	probePort  int
	healthUp   bool
}

// New creates a node. stateDir should live in the app private dir; wiping it forces a new login.
func New(stateDir string, hostname string) *Node {
	return &Node{stateDir: stateDir, hostname: hostname, status: "idle"}
}

// SetAuthKey sets a tailnet auth key. Leave empty to log in via browser URL instead.
func (n *Node) SetAuthKey(key string) {
	n.mu.Lock()
	defer n.mu.Unlock()
	n.authKey = key
}

// SetProbeAddr sets the host:port the built-in self-check dials (normally the NAS
// tailnet address). Empty host disables the self-check until a target is set.
func (n *Node) SetProbeAddr(host string, port int) {
	n.mu.Lock()
	defer n.mu.Unlock()
	n.probeHost = strings.TrimSpace(host)
	if port <= 0 || port > 65535 {
		port = 7801
	}
	n.probePort = port
}

func (n *Node) upServer() *tsnet.Server {
	n.mu.Lock()
	defer n.mu.Unlock()
	return n.srv
}

// Start brings the node up and records the SOCKS5 port. It returns immediately;
// poll Status() and AuthURL() for login progress.
func (n *Node) Start() error {
	n.mu.Lock()
	if n.started {
		n.mu.Unlock()
		return nil
	}
	stateDir := n.stateDir
	n.started = true
	n.stopping = false
	n.status = "starting"
	n.upFails = 0
	n.probeFails = 0
	n.gen++
	gen := n.gen
	ln := n.ln
	n.mu.Unlock()

	prepare(stateDir)
	n.diag()

	if ln == nil {
		l, err := net.Listen("tcp", "127.0.0.1:0")
		if err != nil {
			n.trace("listen failed: %v", err)
			n.mu.Lock()
			n.status = "error"
			n.lastErr = err.Error()
			n.mu.Unlock()
			return err
		}
		n.mu.Lock()
		n.ln = l
		n.socks = l.Addr().String()
		n.status = "running"
		n.mu.Unlock()
		n.trace("socks listener ready at %s", l.Addr().String())
		go n.serveSocks(l)
	}

	go n.upLoop(gen)
	return nil
}

// newServer builds a tsnet.Server with our logging + login-URL capture.
func (n *Node) newServer() *tsnet.Server {
	n.mu.Lock()
	stateDir, hostname, authKey := n.stateDir, n.hostname, n.authKey
	n.mu.Unlock()
	return &tsnet.Server{
		Dir:      stateDir,
		Hostname: hostname,
		AuthKey:  authKey,
		Logf: func(format string, args ...any) {
			msg := fmt.Sprintf(format, args...)
			n.trace("tsnet: %s", msg)
			// tsnet prints the login URL in its logs; capture it for the UI.
			if i := strings.Index(msg, "https://login.tailscale.com/"); i >= 0 {
				url := msg[i:]
				if j := strings.IndexAny(url, " \n\t"); j > 0 {
					url = url[:j]
				}
				n.mu.Lock()
				n.authURL = url
				n.mu.Unlock()
			}
		},
	}
}

// upLoop brings one tsnet.Server up. gen identifies the attempt: a newer restart
// makes the old loop bail out instead of overwriting the fresh status.
func (n *Node) upLoop(gen int) {
	srv := n.newServer()
	n.mu.Lock()
	if gen != n.gen || !n.started || n.stopping {
		n.mu.Unlock()
		_ = srv.Close()
		return
	}
	n.srv = srv
	n.mu.Unlock()

	ctx, cancel := context.WithTimeout(context.Background(), upTimeout)
	defer cancel()
	if _, err := srv.Up(ctx); err != nil {
		n.trace("up failed: %v", err)
		n.mu.Lock()
		if gen == n.gen {
			n.lastErr = err.Error()
			if n.srv == srv {
				n.srv = nil
			}
			if n.status == "running" || n.status == "starting" {
				n.status = "needs_login"
			}
		}
		alive := gen == n.gen && n.started && !n.stopping
		n.mu.Unlock()
		if alive {
			// P3-91：登录等待超时 / 控制面暂时不可达都不该让节点永久停在 needs_login。
			// 换个全新 Server（同一 stateDir、同一 SOCKS 监听）退避重试，直到起来或被 Stop/restart 接管。
			n.scheduleUpRetry(gen, err.Error())
		}
		return
	}

	n.trace("up ok: status connected")
	n.mu.Lock()
	if gen != n.gen || n.stopping {
		n.mu.Unlock()
		return
	}
	n.status = "connected"
	n.authURL = "" // P3-89：已连上，不能再让设置页一直挂着「还没登录」和登录按钮
	n.upFails = 0
	n.probeFails = 0
	startHealth := !n.healthUp
	n.healthUp = true
	n.mu.Unlock()

	if n.hasProbeTarget() {
		if n.probeOnce() {
			n.trace("socks probe to NAS ok via %s", n.socksNow())
		} else {
			n.trace("socks probe to NAS failed right after up")
		}
	} else {
		n.trace("socks probe skipped: no probe target configured")
	}
	if startHealth {
		go n.healthLoop()
	}
}

// scheduleUpRetry waits (exponential backoff, capped) and then starts a fresh tsnet.Server
// for the same generation. Only one retry chain can exist per gen: upLoop is the sole caller
// and each failure schedules the next attempt; restart()/Start()/Stop() bump gen, which
// turns any sleeping retry into a no-op.
func (n *Node) scheduleUpRetry(gen int, reason string) {
	n.mu.Lock()
	if gen != n.gen || !n.started || n.stopping {
		n.mu.Unlock()
		return
	}
	n.upFails++
	fails := n.upFails
	n.mu.Unlock()
	delay := upRetryBase
	for i := 1; i < fails && delay < upRetryMax; i++ {
		delay *= 2
	}
	if delay > upRetryMax {
		delay = upRetryMax
	}
	n.trace("up retry #%d in %s (%s)", fails, delay, reason)
	go func() {
		time.Sleep(delay)
		n.mu.Lock()
		ok := gen == n.gen && n.started && !n.stopping
		var old *tsnet.Server
		if ok && n.srv != nil {
			old = n.srv
			n.srv = nil
		}
		n.mu.Unlock()
		if !ok {
			return
		}
		if old != nil {
			_ = old.Close()
		}
		n.upLoop(gen)
	}()
}

func (n *Node) socksNow() string {
	n.mu.Lock()
	defer n.mu.Unlock()
	return n.socks
}

// healthLoop keeps asking "can we really reach the NAS". It never returns while the
// node is started; it flips status to degraded/recovered so the Kotlin watcher can
// fire a catch-up sync, and rebuilds the node if it stays broken.
func (n *Node) healthLoop() {
	for {
		n.mu.Lock()
		started, stopping, fails := n.started, n.stopping, n.probeFails
		gen := n.gen
		n.mu.Unlock()
		if !started || stopping {
			n.mu.Lock()
			n.healthUp = false
			n.mu.Unlock()
			return
		}
		wait := probeIntervalUp
		if fails > 0 {
			wait = probeIntervalDown
		}
		time.Sleep(wait)

		n.mu.Lock()
		if gen != n.gen || !n.started || n.stopping {
			n.mu.Unlock()
			continue
		}
		st := n.status
		n.mu.Unlock()
		if st != "connected" && st != "degraded" {
			continue
		}
		if !n.hasProbeTarget() {
			// P3-108：还没学到任何组网地址（没配对 / 只配了局域网）—— 没东西可探，
			// 不能拿写死的地址去探，也不能算作失败。
			n.mu.Lock()
			n.probeFails = 0
			n.mu.Unlock()
			continue
		}

		if n.probeOnce() {
			n.mu.Lock()
			wasDegraded := n.status == "degraded"
			n.probeFails = 0
			if wasDegraded {
				n.status = "connected"
				n.lastErr = ""
			}
			n.mu.Unlock()
			if wasDegraded {
				n.trace("probe recovered, back to connected")
			}
			continue
		}

		n.mu.Lock()
		if gen != n.gen {
			n.mu.Unlock()
			continue
		}
		n.probeFails++
		failsNow := n.probeFails
		restart := failsNow >= probeFailsRestart
		if failsNow >= probeFailsDegrade && n.status == "connected" {
			n.status = "degraded"
			n.lastErr = "组网探不通 NAS，正在重试"
		}
		n.mu.Unlock()
		n.trace("probe failed (%d)", failsNow)
		if restart {
			n.restart("probe failed " + strconv.Itoa(failsNow) + " times")
			return
		}
	}
}

// restart rebuilds the tsnet node on the same state directory and the same SOCKS
// listener, so the app-side proxy address stays valid.
func (n *Node) restart(reason string) {
	n.mu.Lock()
	if !n.started || n.stopping {
		n.mu.Unlock()
		return
	}
	old := n.srv
	n.gen++
	gen := n.gen
	n.srv = nil
	n.status = "starting"
	n.lastErr = ""
	n.probeFails = 0
	n.upFails = 0
	// P3-97：旧 healthLoop 调完 restart 就 return 了；这里必须把 healthUp 复位，
	// 否则重建后的 upLoop 见「healthUp 已为 true」不会拉起新的探活循环，
	// 此后既不会 degraded 也不会再自愈重建，status 长期假 connected。
	n.healthUp = false
	n.mu.Unlock()

	n.trace("restarting tsnet: %s", reason)
	if old != nil {
		_ = old.Close()
	}
	go n.upLoop(gen)
}

// Status returns idle, starting, running, needs_login, connected, degraded or error.
func (n *Node) Status() string {
	n.mu.Lock()
	defer n.mu.Unlock()
	return n.status
}

// AuthURL returns the browser login URL when the node is not logged in yet.
func (n *Node) AuthURL() string {
	n.mu.Lock()
	defer n.mu.Unlock()
	return n.authURL
}

// SocksAddr returns 127.0.0.1:port to use as a SOCKS5 proxy.
func (n *Node) SocksAddr() string {
	n.mu.Lock()
	defer n.mu.Unlock()
	return n.socks
}

// LastError returns the most recent error text for the UI.
func (n *Node) LastError() string {
	n.mu.Lock()
	defer n.mu.Unlock()
	return n.lastErr
}

// ProbeNow runs the self-check once and reports whether the NAS is reachable through
// the tailnet right now. The settings page uses it for "测试组网".
func (n *Node) ProbeNow() bool {
	if n.Status() != "connected" && n.Status() != "degraded" {
		return false
	}
	if !n.hasProbeTarget() {
		return false
	}
	return n.probeOnce()
}

// Stop shuts the node down.
func (n *Node) Stop() {
	n.mu.Lock()
	srv := n.srv
	ln := n.ln
	n.srv = nil
	n.ln = nil
	n.started = false
	n.stopping = true
	n.gen++
	n.status = "idle"
	n.socks = ""
	n.authURL = ""
	n.upFails = 0
	n.healthUp = false
	n.mu.Unlock()
	if srv != nil {
		_ = srv.Close()
	}
	if ln != nil {
		_ = ln.Close()
	}
}
