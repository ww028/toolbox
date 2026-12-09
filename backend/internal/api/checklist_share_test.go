package api

import (
	"crypto/sha256"
	"encoding/hex"
	"testing"
)

func TestNewChecklistShareToken(t *testing.T) {
	token, hash, err := newChecklistShareToken()
	if err != nil {
		t.Fatalf("generate token: %v", err)
	}
	if !checklistShareTokenPattern.MatchString(token) {
		t.Fatalf("token %q should be 32 lowercase hex chars", token)
	}
	sum := sha256.Sum256([]byte(token))
	if want := hex.EncodeToString(sum[:]); hash != want {
		t.Fatalf("hash mismatch: got %s want %s", hash, want)
	}
	other, _, err := newChecklistShareToken()
	if err != nil {
		t.Fatalf("generate second token: %v", err)
	}
	if other == token {
		t.Fatal("tokens should be unique")
	}
}
