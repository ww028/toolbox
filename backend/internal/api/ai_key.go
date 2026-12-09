package api

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"io"
	"log"
	"net/http"
	"strings"
)

const aiKeyMaxChars = 512

// aiKeyCipher 用 AES-256-GCM 加解密用户个人 Key；密钥由 USER_AI_KEY_SECRET 派生。
type aiKeyCipher struct {
	key [32]byte
}

func newAIKeyCipher(secret string) *aiKeyCipher {
	secret = strings.TrimSpace(secret)
	if secret == "" {
		return nil
	}
	if len(secret) < 16 {
		log.Printf("[ai] USER_AI_KEY_SECRET 少于 16 字符，个人 Key 功能已禁用")
		return nil
	}
	return &aiKeyCipher{key: sha256.Sum256([]byte(secret))}
}

func (c *aiKeyCipher) encrypt(uid, plain string) (ciphertext, nonce string, err error) {
	block, err := aes.NewCipher(c.key[:])
	if err != nil {
		return "", "", err
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return "", "", err
	}
	rawNonce := make([]byte, gcm.NonceSize())
	if _, err = io.ReadFull(rand.Reader, rawNonce); err != nil {
		return "", "", err
	}
	sealed := gcm.Seal(nil, rawNonce, []byte(plain), []byte("ai-key:"+uid))
	return base64.StdEncoding.EncodeToString(sealed), base64.StdEncoding.EncodeToString(rawNonce), nil
}

func (c *aiKeyCipher) decrypt(uid, ciphertext, nonce string) (string, error) {
	block, err := aes.NewCipher(c.key[:])
	if err != nil {
		return "", err
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return "", err
	}
	rawNonce, err := base64.StdEncoding.DecodeString(nonce)
	if err != nil {
		return "", err
	}
	sealed, err := base64.StdEncoding.DecodeString(ciphertext)
	if err != nil {
		return "", err
	}
	plain, err := gcm.Open(nil, rawNonce, sealed, []byte("ai-key:"+uid))
	if err != nil {
		return "", err
	}
	return string(plain), nil
}

type aiKeySource string

const (
	aiKeyNone           aiKeySource = "none"
	aiKeyUser           aiKeySource = "user"
	aiKeyServer         aiKeySource = "server"
	aiKeyServerFallback aiKeySource = "server_fallback"
)

// resolveAIKey 选择本次 AI 请求使用的 Key：个人 Key 优先，其次服务端 Key。
func (s *Server) resolveAIKey(r *http.Request) (string, aiKeySource, bool) {
	if s.ai == nil {
		return "", aiKeyNone, false
	}
	userKeyPresent := false
	if s.ai.userKeyCipher != nil && s.aiKeys != nil {
		if user, ok := userOf(r); ok {
			record, err := s.aiKeys.GetUserAIKey(r.Context(), user.UID)
			if err != nil {
				log.Printf("[ai] load user key failed uid=%s err=%v", user.UID, err)
			} else if record != nil {
				userKeyPresent = true
				key, decryptErr := s.ai.userKeyCipher.decrypt(user.UID, record.Ciphertext, record.Nonce)
				if decryptErr != nil {
					log.Printf("[ai] user key decrypt failed uid=%s", user.UID)
				} else if trimmed := strings.TrimSpace(key); trimmed != "" {
					return trimmed, aiKeyUser, true
				}
			}
		}
	}
	if s.ai.Enabled {
		if key := strings.TrimSpace(s.ai.APIKey); key != "" {
			if userKeyPresent {
				return key, aiKeyServerFallback, true
			}
			return key, aiKeyServer, true
		}
	}
	return "", aiKeyNone, false
}

// putAIKey 保存当前账号的个人 Key；只返回是否已设置，不回显 Key。
func (s *Server) putAIKey(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	if s.ai == nil || s.ai.userKeyCipher == nil || s.aiKeys == nil {
		writeAIError(w, r, http.StatusServiceUnavailable, "user_key_disabled", "服务端未开启个人 Key")
		return
	}
	user, _ := userOf(r)
	r.Body = http.MaxBytesReader(w, r.Body, 4<<10)
	var body struct {
		Key string `json:"key"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		var maxErr *http.MaxBytesError
		if errors.As(err, &maxErr) {
			writeAIError(w, r, http.StatusRequestEntityTooLarge, "payload_too_large", "Key 内容过长")
			return
		}
		writeAIError(w, r, http.StatusBadRequest, "invalid_argument", "请求体格式不正确")
		return
	}
	key := strings.TrimSpace(body.Key)
	if key == "" {
		writeAIError(w, r, http.StatusBadRequest, "invalid_argument", "Key 不能为空")
		return
	}
	if len(key) > aiKeyMaxChars {
		writeAIError(w, r, http.StatusBadRequest, "invalid_argument", "Key 过长")
		return
	}
	ciphertext, nonce, err := s.ai.userKeyCipher.encrypt(user.UID, key)
	if err != nil {
		writeAIError(w, r, http.StatusInternalServerError, "ai_upstream_error", "保存个人 Key 失败")
		return
	}
	if err := s.aiKeys.SetUserAIKey(r.Context(), user.UID, ciphertext, nonce); err != nil {
		writeAIError(w, r, http.StatusInternalServerError, "ai_upstream_error", "保存个人 Key 失败")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"userKeySet": true})
}

// deleteAIKey 清除当前账号的个人 Key，之后回退到服务端 Key。
func (s *Server) deleteAIKey(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	if s.ai == nil || s.ai.userKeyCipher == nil || s.aiKeys == nil {
		writeAIError(w, r, http.StatusServiceUnavailable, "user_key_disabled", "服务端未开启个人 Key")
		return
	}
	user, _ := userOf(r)
	if err := s.aiKeys.DeleteUserAIKey(r.Context(), user.UID); err != nil {
		writeAIError(w, r, http.StatusInternalServerError, "ai_upstream_error", "清除个人 Key 失败")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"userKeySet": false})
}
