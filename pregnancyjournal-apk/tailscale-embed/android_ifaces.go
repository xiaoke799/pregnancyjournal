//go:build android

// Android 11+ 的 untrusted_app 不能再走 netlink 取网络接口/路由，标准库
// net.Interfaces() 必定报 "route ip+net: netlinkrib: permission denied"。
// tsnet 启动第一步 netmon.New 就要这份接口清单，于是整条内置组网起不来
// （真机 Mi 11 / Android 14 实测就是这个报错）。
//
// tailscale 在 netmon 里留了官方钩子 netmon.RegisterInterfaceGetter，给 Android
// 应用注册替代实现用。这里由 Java 侧（ConnectivityManager，权限内最稳）把网卡和
// 地址清单塞进来，Go 侧据此构造 netmon.Interface，让 netmon 的 link state 有
// 真正的 HaveV4 / AnyInterfaceUp —— 否则 magicsock 会一直 NetworkUp(false)，
// 控制面登录与 DERP 中继都连不上（真机日志里的 link state ifs={} 就是这一步）。
//
// Android 上 netmon 没有 netlink 可订阅，用的是每 10 秒一次的轮询（见
// netmon/netmon_polling.go + polling.go），所以 Java 侧在网络变化时重推一次清单，
// 最多 10 秒就会被 netmon 读到并触发 link change，magicsock 据此重算 endpoint。
package pjts

import (
	"encoding/json"
	"net"
	"sync"

	"tailscale.com/net/netmon"
)

type ifaceIn struct {
	Name  string   `json:"name"`
	Index int      `json:"index"`
	MTU   int      `json:"mtu"`
	Up    bool     `json:"up"`
	Addrs []string `json:"addrs"`
}

type ifaceListIn struct {
	Ifs []ifaceIn `json:"ifs"`
}

// injectedIfaces 由 Java 侧写入、由 netmon 的轮询 goroutine 读取，
// 必须整份替换（不能原地改 slice），否则就是数据竞争。
var (
	ifaceMu        sync.RWMutex
	injectedIfaces []netmon.Interface
	injectedCount  int
)

// SetInterfaces takes a JSON list from the Java side, e.g.
//
//	{"ifs":[{"name":"wlan0","index":2,"mtu":1500,"up":true,"addrs":["192.168.1.127/24"]}]}
//
// The Java side calls it at start and again on every default-network change, so
// tsnet follows Wi-Fi/mobile switches instead of using the addresses it saw at boot.
func SetInterfaces(jsonStr string) {
	var in ifaceListIn
	if err := json.Unmarshal([]byte(jsonStr), &in); err != nil {
		return
	}
	out := make([]netmon.Interface, 0, len(in.Ifs))
	for _, fi := range in.Ifs {
		mtu := fi.MTU
		if mtu <= 0 {
			mtu = 1500
		}
		flags := net.FlagUp
		if !fi.Up {
			flags = 0
		}
		ni := &net.Interface{Index: fi.Index, MTU: mtu, Name: fi.Name, Flags: flags}
		var addrs []net.Addr
		for _, a := range fi.Addrs {
			ip, ipnet, err := net.ParseCIDR(a)
			if err != nil {
				continue
			}
			addrs = append(addrs, &net.IPNet{IP: ip, Mask: ipnet.Mask})
		}
		out = append(out, netmon.Interface{Interface: ni, AltAddrs: addrs})
	}
	ifaceMu.Lock()
	injectedIfaces = out
	injectedCount = len(out)
	ifaceMu.Unlock()
}

// InterfaceCount returns how many interfaces the Java side last reported (0 when it
// has not reported yet). The Kotlin side logs it so a "no interfaces" bug is obvious.
func InterfaceCount() int {
	ifaceMu.RLock()
	defer ifaceMu.RUnlock()
	return injectedCount
}

// SetDefaultRoute tells netmon which interface currently carries the default route
// (Android's ConnectivityManager knows, the process cannot read /proc/net/route).
// It is what the official Android client calls on every network switch; without it
// portmapping/UPnP keep looking at the boot-time guess.
func SetDefaultRoute(ifName string) {
	netmon.UpdateLastKnownDefaultRouteInterface(ifName)
}

func init() {
	netmon.RegisterInterfaceGetter(func() ([]netmon.Interface, error) {
		ifs, err := net.Interfaces()
		if err == nil && len(ifs) > 0 {
			out := make([]netmon.Interface, 0, len(ifs))
			for i := range ifs {
				out = append(out, netmon.Interface{Interface: &ifs[i]})
			}
			return out, nil
		}
		// Android 上这是常态：用 Java 侧塞进来的清单。
		ifaceMu.RLock()
		defer ifaceMu.RUnlock()
		return injectedIfaces, nil
	})
}
