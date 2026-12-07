package api

import (
	"strings"
	"testing"

	"github.com/ww028/toolbox/backend/internal/store"
)

func TestNormalizeChecklistDraft(t *testing.T) {
	valid := []store.ChecklistGroup{
		{ID: "g1", Name: " 证件 ", Items: []store.ChecklistItem{
			{ID: "i1", Name: " 身份证 ", Qty: " 1 ", Note: " 随身 "},
			{ID: "i2", Name: "护照"},
		}},
	}

	name, groups, err := normalizeChecklistDraft(" 商务出差 ", valid)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if name != "商务出差" {
		t.Fatalf("name = %q", name)
	}
	if groups[0].Name != "证件" || groups[0].Items[0].Name != "身份证" {
		t.Fatalf("groups were not trimmed: %+v", groups[0])
	}
	if groups[0].Items[0].Qty != "1" || groups[0].Items[0].Note != "随身" {
		t.Fatalf("item fields were not trimmed: %+v", groups[0].Items[0])
	}

	cases := []struct {
		name   string
		input  string
		groups []store.ChecklistGroup
		want   string
	}{
		{name: "empty name", input: "  ", groups: valid, want: "清单名称不能为空"},
		{name: "long name", input: strings.Repeat("清单", 33), groups: valid, want: "不能超过"},
		{name: "empty group", input: "出差", groups: []store.ChecklistGroup{{Name: " "}}, want: "分组"},
		{name: "empty item", input: "出差", groups: []store.ChecklistGroup{{Name: "证件", Items: []store.ChecklistItem{{ID: "a", Name: " "}}}}, want: "物品名称不能为空"},
		{name: "missing id", input: "出差", groups: []store.ChecklistGroup{{Name: "证件", Items: []store.ChecklistItem{{Name: "身份证"}}}}, want: "缺少 ID"},
		{name: "duplicate id", input: "出差", groups: []store.ChecklistGroup{
			{Name: "证件", Items: []store.ChecklistItem{{ID: "a", Name: "身份证"}}},
			{Name: "衣物", Items: []store.ChecklistItem{{ID: "a", Name: "外套"}}},
		}, want: "ID 重复"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			_, _, err := normalizeChecklistDraft(tc.input, tc.groups)
			if err == nil || !strings.Contains(err.Error(), tc.want) {
				t.Fatalf("error = %v, want contains %q", err, tc.want)
			}
		})
	}
}
