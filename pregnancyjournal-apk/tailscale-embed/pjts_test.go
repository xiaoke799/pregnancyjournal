package pjts

import (
	"testing"
)

func TestProbeTargetNoHardcodedFallback(t *testing.T) {
	n := New(t.TempDir(), "pj-test")
	if h, p := n.probeTarget(); h != "" || p != 0 {
		t.Fatalf("空目标不应回退写死地址，得到 %q:%d", h, p)
	}
	if n.hasProbeTarget() {
		t.Fatal("未设目标时 hasProbeTarget 应为 false")
	}
	if n.probeOnce() {
		t.Fatal("未设目标时 probeOnce 应为 false")
	}
	n.SetProbeAddr("100.64.0.7", 7801)
	if h, p := n.probeTarget(); h != "100.64.0.7" || p != 7801 {
		t.Fatalf("设目标后得到 %q:%d", h, p)
	}
	if !n.hasProbeTarget() {
		t.Fatal("设目标后 hasProbeTarget 应为 true")
	}
	n.SetProbeAddr("  100.64.0.8  ", 0)
	if h, p := n.probeTarget(); h != "100.64.0.8" || p != 7801 {
		t.Fatalf("端口非法应回落 7801，得到 %q:%d", h, p)
	}
	n.SetProbeAddr("", 0)
	if n.hasProbeTarget() {
		t.Fatal("清空目标后应停用自检")
	}
}

func TestRestartResetsHealthUpAndBackoff(t *testing.T) {
	n := New(t.TempDir(), "pj-test")
	n.started = true
	n.healthUp = true
	n.upFails = 3
	n.probeFails = 5
	n.restart("test reset")
	n.mu.Lock()
	hu, uf, pf, st := n.healthUp, n.upFails, n.probeFails, n.status
	n.mu.Unlock()
	if hu {
		t.Fatal("restart 后 healthUp 必须复位（P3-97）")
	}
	if uf != 0 || pf != 0 || st != "starting" {
		t.Fatalf("restart 后状态不对: upFails=%d probeFails=%d status=%q", uf, pf, st)
	}
	n.Stop()
}

func TestScheduleUpRetryBackoff(t *testing.T) {
	n := New(t.TempDir(), "pj-test")
	n.started = true
	n.gen = 1
	for i := 1; i <= 6; i++ {
		n.scheduleUpRetry(1, "x")
		n.mu.Lock()
		f := n.upFails
		n.mu.Unlock()
		if f != i {
			t.Fatalf("第 %d 次排程后 upFails=%d", i, f)
		}
	}
	want := []int{5, 10, 20, 40, 60, 60}
	for i, w := range want {
		d := upRetryBase
		fails := i + 1
		for k := 1; k < fails && d < upRetryMax; k++ {
			d *= 2
		}
		if d > upRetryMax {
			d = upRetryMax
		}
		if int(d.Seconds()) != w {
			t.Fatalf("第 %d 档延迟=%v want %ds", fails, d, w)
		}
	}
	n.mu.Lock()
	n.gen = 2
	n.mu.Unlock()
	n.Stop()
}
