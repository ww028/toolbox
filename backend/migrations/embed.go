// Package migrations 内嵌建表脚本，随二进制一起发布，避免部署时丢文件。
package migrations

import "embed"

//go:embed *.sql
var FS embed.FS
