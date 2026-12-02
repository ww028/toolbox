package api

import (
	"bytes"
	"image"
	"image/jpeg"

	"github.com/disintegration/imaging"
	xdraw "golang.org/x/image/draw"
	_ "golang.org/x/image/webp"
)

const thumbMaxEdge = 480

// makeThumb 生成最长边 480 的 JPEG 缩略图；解码器会按 EXIF 方向自动转正。
// 无法解码时返回 nil，列表回退原图。
func makeThumb(b []byte, mime string) []byte {
	switch mime {
	case "image/jpeg", "image/png", "image/webp":
	default:
		return nil
	}
	src, err := imaging.Decode(bytes.NewReader(b), imaging.AutoOrientation(true))
	if err != nil {
		return nil
	}
	thumb := imaging.Fit(src, thumbMaxEdge, thumbMaxEdge, imaging.Lanczos)
	if thumb.Bounds().Empty() {
		return nil
	}
	// 统一白底，透明 PNG 转 JPEG 缩略图不会发黑
	dst := image.NewRGBA(thumb.Bounds())
	xdraw.Draw(dst, dst.Bounds(), image.White, image.Point{}, xdraw.Src)
	xdraw.Draw(dst, dst.Bounds(), thumb, thumb.Bounds().Min, xdraw.Over)
	var buf bytes.Buffer
	if err := jpeg.Encode(&buf, dst, &jpeg.Options{Quality: 75}); err != nil {
		return nil
	}
	return buf.Bytes()
}
