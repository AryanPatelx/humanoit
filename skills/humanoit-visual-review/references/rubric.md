# Visual evidence rubric

Judge each effect separately. A close-up should cover the exact feature under discussion, including its origin and edges. If the second render uses brighter lighting, report the brighter highlight but mark the effect of the material on brightness as insufficient evidence until lighting and exposure match.

| Check | Look for |
| --- | --- |
| Scale and light | Compare silhouette, focal hierarchy and broad highlights first. Inspect seams, tiling, repetitive patterns and overly sharp edges close up. Reserve motion and shimmer claims for moving evidence. |
| Metal | Look for varied deposits in sheltered areas, plausible exposed edges and a change in highlight width between oxide and metal. Check that shallow wear does not read as a row of deep cuts. Confirm roughness and metalness from maps when available. |
| Textile | Compare weave scale to stitches and grain to panel direction. Inspect dye, trim, seams and drape. Trace each crease to tension or compression and check its taper. Flag floating folds, wet sheen or distracting patterning at distance. |
| Skin | Compare tone under matched exposure. Inspect pore scale, regional variation and highlights for uniform noise, waxiness or loss of identity. |
| Silhouette | Distinguish shading from actual contours. Inspect cutouts for coverage and back views. Require geometry or appropriate depth evidence before crediting real folds or projecting fibers. |

## Technical evidence

Record fixture revision, renderer, settings, resolution, strength, and test scope. Mark each check measured, failed or unverified. Never infer map integrity, performance or export parity from a still.

- Compare untouched default, intermediate, full and disabled again. Report changed pixel count or mean absolute RGB error with scale, crop and tolerance. For exact restoration expect zero. Check that original maps remain byte-identical separately from intended changes to derived maps.
- Check UVs, tangents, rig, material names and saved settings when evidence permits. Distinguish reselecting a base material from exercising editor undo and save/reopen.
- Compare an actual exported and reloaded mesh against its portable reference under matched lighting. Report format, byte size and discrepancies. Keep custom preview effects separate.
- Report texture memory estimates separately from measured residency. Include frame time, sample count, hardware and cold or warm startup only when measured with permission. Avoid overlapping performance work.
- Report what a number measures. Large pixel changes do not establish realism. Preserve the original evidence so another reviewer can repeat the comparison.
