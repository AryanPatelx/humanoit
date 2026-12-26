# Numerical inspection

Start with `humanoit_inspect` in a paired editor. With control enabled and the editor idle, call `humanoit_inspect_geometry` with `{}`. Follow `next` as the next `offset` until null. No capture or project file grant is needed. The tool reads the figure tree, including hidden nodes, without rendering, posing, opening files or changing the camera.

For an explicitly selected local GLB, pipe its bytes into the repository CLI with Node 22.12 or newer. Use only a user-selected file or an authorized project file. The CLI reads stdin only. Keep all reports local.

```sh
node scripts/inspect-glb.mjs < selected.glb
node scripts/inspect-glb.mjs '{"id":"node:0/primitive:0","vertices":[0,1]}' < selected.glb
```

On PowerShell 7.4 or newer, use a binary pipeline.

```powershell
Get-Content -LiteralPath .\selected.glb -AsByteStream -Raw | node scripts/inspect-glb.mjs
```

## Measure and compare

Select a mesh ID from the inventory. Both entry points accept the same query.

```json
{"id":"body","vertices":[0,1],"point":[0,1,0],"region":[[-0.1,0.9,-0.1],[0.1,1.1,0.1]]}
```

- Read world positions in metres, Y up. Matrices are column-major. Region bounds include only vertices inside the box. Up to eight vertex indices return landmarks in request order. Exactly two also return their straight-line distance. A world point returns the nearest valid triangle and unsigned distance across the selected surface. Pass `nearest.indices` as `vertices` to inspect the three corners of the closest face without knowing their IDs in advance. For a clearance sample, use a landmark on one part as the point on another.
- Compare the same query before and after an authorized change. Check IDs, parent, name, vertex order and triangle counts first. Subtract corresponding landmark coordinates or distances and multiply by 1000 for millimetres. Editor IDs are child-index paths except for `body`. Re-enumerate after hierarchy changes. GLB IDs use source node and primitive indices. For compatible static files, `partId` uses the assembly convention of a source digest prefix and depth-first mesh ordinal. Re-exporting changes the digest. Never infer editability from an ID.
- The native fitted body uses current positions before render seams and trimming, compared with the fitted rest positions. Other editor meshes use the current CPU buffers and cached transforms. Shader offsets, simulation on the GPU, draw ranges and texture uniforms may differ. GLB local bounds use base positions. World bounds apply default morph weights and skinning or node transforms, without advancing animation. The coordinateDelta field states its reference frames. A rigid parent translation can change bind-local to posed-world coordinates without stretching anything. Use maxEdgeLengthChange in detail queries for the largest absolute edge-length change in metres. It includes scale and excludes skipped or degenerate triangles. A zero value cannot rule out bending. Morph ranges are signed component extrema in metres, not slider limits.
- Topology counts use shared indices per primitive or editor mesh. Edges with one face may be seams, open clothing or hair cards. More than two faces indicate non-manifold edges. Invalid faces and triangles of area at most 1e-14 square metres are excluded from edge and distance checks. Bounds and sampled distances cannot establish collision freedom. Use visual review for likeness, shading and appearance.
- Missing, null or unavailable fields mean the data was absent, unsupported or over budget. Pages contain up to eight entries and 1.5 million vertices. Detailed topology stops at 400,000 triangles. GLB limits include 128 MiB, one embedded buffer, no image URIs, 800,000 vertices per primitive and 256 targets within a deformation budget. The default scene is used, or all roots when unspecified. Only uncompressed triangles are measured. Embedded PNG and common JPEG dimensions are read from headers. Detail lists show up to 32 GLB joints and morphs, 16 editor groups and morphs and eight editor materials. This is a geometry probe, not a full glTF validator.
