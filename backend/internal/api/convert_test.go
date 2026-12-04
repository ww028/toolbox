package api

import (
	"bytes"
	"encoding/json"
	"io"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
)

func TestConvertTargetForExt(t *testing.T) {
	cases := map[string]string{
		".doc":  "pdf",
		".docx": "pdf",
		".ppt":  "pdf",
		".pptx": "pdf",
		".pdf":  "docx",
	}
	for ext, want := range cases {
		got, ok := convertTargetForExt(ext)
		if !ok || got != want {
			t.Fatalf("%s: got %q/%v want %q", ext, got, ok, want)
		}
	}
	if _, ok := convertTargetForExt(".txt"); ok {
		t.Fatal(".txt should not be supported")
	}
}

func TestConvertOutputName(t *testing.T) {
	if got := convertOutputName("季度报告.docx", "pdf"); got != "季度报告.pdf" {
		t.Fatalf("got %q", got)
	}
	if got := convertOutputName("../../secret.ppt", "pdf"); got != "secret.pdf" {
		t.Fatalf("path traversal not stripped: %q", got)
	}
	if got := convertOutputName("", "docx"); got != "converted.docx" {
		t.Fatalf("got %q", got)
	}
}

func convertRequest(t *testing.T, filename string, content []byte, target string) *http.Request {
	t.Helper()
	var buf bytes.Buffer
	writer := multipart.NewWriter(&buf)
	part, err := writer.CreateFormFile("file", filename)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := part.Write(content); err != nil {
		t.Fatal(err)
	}
	if err := writer.WriteField("target", target); err != nil {
		t.Fatal(err)
	}
	if err := writer.Close(); err != nil {
		t.Fatal(err)
	}
	req := httptest.NewRequest(http.MethodPost, "/api/v1/convert", &buf)
	req.Header.Set("Content-Type", writer.FormDataContentType())
	return req
}

func TestConvertOfficeForwardsToWorker(t *testing.T) {
	var seenTarget, seenName string
	worker := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/convert" || r.Method != http.MethodPost {
			t.Errorf("unexpected worker request %s %s", r.Method, r.URL.Path)
		}
		seenTarget = r.Header.Get("X-Target")
		name, _ := url.PathUnescape(r.Header.Get("X-Filename"))
		seenName = name
		body, _ := io.ReadAll(r.Body)
		if string(body) != "fake-docx" {
			t.Errorf("worker body = %q", body)
		}
		w.Header().Set("Content-Type", "application/pdf")
		w.Header().Set("X-Convert-Fallback", "text")
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte("%PDF-1.7 converted"))
	}))
	defer worker.Close()
	t.Setenv("OFFICE_WORKER_URL", worker.URL)

	req := convertRequest(t, "测试文档.docx", []byte("fake-docx"), "pdf")
	rec := httptest.NewRecorder()
	(&Server{}).convertOffice(rec, req)

	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d body = %s", rec.Code, rec.Body.String())
	}
	if seenTarget != "pdf" || seenName != "测试文档.docx" {
		t.Fatalf("worker got target=%q name=%q", seenTarget, seenName)
	}
	if got := rec.Body.String(); got != "%PDF-1.7 converted" {
		t.Fatalf("body = %q", got)
	}
	if got := rec.Header().Get("Content-Disposition"); !strings.Contains(got, "filename*=UTF-8''") || !strings.HasSuffix(got, ".pdf") {
		t.Fatalf("Content-Disposition = %q", got)
	}
	if rec.Header().Get("X-Convert-Fallback") != "text" {
		t.Fatal("fallback header not forwarded")
	}
}

func TestConvertOfficeMapsWorkerError(t *testing.T) {
	worker := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusUnprocessableEntity)
		_, _ = w.Write([]byte(`{"error":{"code":"scanned_pdf","message":"扫描件需要 OCR"}}`))
	}))
	defer worker.Close()
	t.Setenv("OFFICE_WORKER_URL", worker.URL)

	req := convertRequest(t, "scan.pdf", []byte("%PDF-1.7"), "docx")
	rec := httptest.NewRecorder()
	(&Server{}).convertOffice(rec, req)

	if rec.Code != http.StatusUnprocessableEntity {
		t.Fatalf("status = %d", rec.Code)
	}
	var payload struct {
		Error struct {
			Code    string `json:"code"`
			Message string `json:"message"`
		} `json:"error"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &payload); err != nil {
		t.Fatal(err)
	}
	if payload.Error.Code != "scanned_pdf" || payload.Error.Message != "扫描件需要 OCR" {
		t.Fatalf("payload = %+v", payload)
	}
}

func TestConvertOfficeDisabled(t *testing.T) {
	t.Setenv("OFFICE_WORKER_URL", "")
	req := convertRequest(t, "a.docx", []byte("x"), "pdf")
	rec := httptest.NewRecorder()
	(&Server{}).convertOffice(rec, req)
	if rec.Code != http.StatusServiceUnavailable || !strings.Contains(rec.Body.String(), "convert_unavailable") {
		t.Fatalf("status = %d body = %s", rec.Code, rec.Body.String())
	}
}

func TestConvertOfficeRejectsWrongTarget(t *testing.T) {
	t.Setenv("OFFICE_WORKER_URL", "http://127.0.0.1:1")
	req := convertRequest(t, "a.pdf", []byte("%PDF-1.7"), "pdf")
	rec := httptest.NewRecorder()
	(&Server{}).convertOffice(rec, req)
	if rec.Code != http.StatusBadRequest || !strings.Contains(rec.Body.String(), "invalid_target") {
		t.Fatalf("status = %d body = %s", rec.Code, rec.Body.String())
	}
}

func TestConvertOfficeRejectsOversize(t *testing.T) {
	t.Setenv("OFFICE_WORKER_URL", "http://127.0.0.1:1")
	t.Setenv("CONVERT_MAX_MB", "1")
	req := convertRequest(t, "big.docx", bytes.Repeat([]byte("x"), 2<<20), "pdf")
	rec := httptest.NewRecorder()
	(&Server{}).convertOffice(rec, req)
	if rec.Code != http.StatusRequestEntityTooLarge || !strings.Contains(rec.Body.String(), "file_too_large") {
		t.Fatalf("status = %d body = %s", rec.Code, rec.Body.String())
	}
}
