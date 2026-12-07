package store

import "testing"

func TestChecklistCountsAndUnchecked(t *testing.T) {
	groups := []ChecklistGroup{
		{ID: "g1", Name: "证件", Items: []ChecklistItem{
			{ID: "a", Name: "身份证", Qty: "1"},
			{ID: "b", Name: "护照"},
		}},
		{ID: "g2", Name: "衣物", Items: []ChecklistItem{
			{ID: "c", Name: "外套"},
		}},
	}
	checked := map[string]bool{"a": true, "b": false, "missing": true}

	total, packed := ChecklistCounts(groups, checked)
	if total != 3 || packed != 1 {
		t.Fatalf("counts = %d/%d, want 1/3", packed, total)
	}

	unchecked := ChecklistUnchecked(groups, checked)
	if len(unchecked) != 2 {
		t.Fatalf("unchecked len = %d, want 2", len(unchecked))
	}
	if unchecked[0].GroupName != "证件" || unchecked[0].ItemName != "护照" {
		t.Fatalf("unchecked[0] = %+v", unchecked[0])
	}
	if unchecked[1].GroupName != "衣物" || unchecked[1].ItemName != "外套" {
		t.Fatalf("unchecked[1] = %+v", unchecked[1])
	}
}

func TestSanitizeChecked(t *testing.T) {
	groups := []ChecklistGroup{{ID: "g", Name: "证件", Items: []ChecklistItem{{ID: "a"}, {ID: "b"}}}}
	got := sanitizeChecked(groups, map[string]bool{"a": true, "b": false, "gone": true})
	if len(got) != 1 || !got["a"] {
		t.Fatalf("sanitizeChecked = %+v, want only a=true", got)
	}
}

func TestDecodeChecklistCheckedToleratesDamagedState(t *testing.T) {
	if got := decodeChecklistChecked([]byte("not json")); len(got) != 0 {
		t.Fatalf("damaged state should decode to empty map, got %+v", got)
	}
	if got := decodeChecklistChecked(nil); len(got) != 0 {
		t.Fatalf("nil state should decode to empty map, got %+v", got)
	}
}
