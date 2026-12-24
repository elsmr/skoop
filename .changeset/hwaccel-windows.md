---
"skoop": minor
---

On Windows, trickplay decodes and scales on the GPU with d3d11va (any vendor), then qsv or cuda when ffmpeg has them; `[hwaccel] mode = "d3d11va"` forces it.
