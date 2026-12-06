package api

import (
	"strings"
	"testing"
)

func TestHumanBytes(t *testing.T) {
	cases := []struct {
		in   int64
		want string
	}{
		{0, "0 B"},
		{512, "512 B"},
		{1023, "1023 B"},
		{1024, "1.0 KB"},
		{200 << 20, "200.0 MB"},
		{int64(1) << 30, "1.0 GB"},
	}
	for _, c := range cases {
		if got := humanBytes(c.in); got != c.want {
			t.Fatalf("humanBytes(%d) = %q, want %q", c.in, got, c.want)
		}
	}
}

func TestQuotaErrorMessage(t *testing.T) {
	err := (&quotaError{Used: 198 << 20, Quota: 200 << 20, Need: 3 << 20}).Error()
	for _, want := range []string{"198.0 MB", "200.0 MB", "3.0 MB"} {
		if !strings.Contains(err, want) {
			t.Fatalf("错误文案缺少 %q：%s", want, err)
		}
	}
}
