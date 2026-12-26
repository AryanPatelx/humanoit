---
name: humanoit-trials
description: Run a disposable, matched character comparison with local Humanoit 1.3 and its existing MCP server.
---

# Review one candidate

Read [fitting](../humanoit-fitting/SKILL.md) and the applicable face, hair and clothing guides in [AGENTS.md](../../AGENTS.md). Existing MCP clients can use humanoit://guide, humanoit://stylization and humanoit://anime. Keep the agent that owns the working copy as the only writer. Reviewers read evidence. Never switch someone else's tab, renew their pairing or change their grants.

1. Identify the exact project, consented references, style and one visible problem. Set aside the right profile before tuning. Pause playback and spin. Obtain a private, self-contained .humanoit copy. For authorized checkpointing use humanoit_save_project with mode checkpoint, exact expectedFile and a new name. Keep originals, copies, recipes, captures and reference paths outside Git and served directories. Use only already installed, permitted assets.
2. Use humanoit_list_controls for current values and units. Start with one small related edit. For realistic faces check profile depth, silhouette, lids, mouth and jaw before skin. For anime first review the underlying shape with animeFace false, then run a separate matched pair with animeFace true to review ink, eye spacing and readability. Illustrated faces can hide native edits. Keep lighting and renderer identical within a pair.
3. Run the local comparison below. Inspect front, left, three-quarter and eyes at equal scale, then expressions. Compare each with the relevant reference. Accept only a clear improvement on the stated target with no new silhouette, asymmetry, occlusion, clipping, shading or motion defects. Inspect every low-area flag. Reject reversals, drift, stale or busy results and incomplete evidence. Try at most three candidates from the same baseline, stopping after two without improvement. Shortlist one before viewing the right profile. A held-out regression vetoes it. Do not tune on the reserved image.
4. Reject by discarding the recipe. The runner always discards editor edits. On explicit acceptance recheck the working filename and baseline, re-read controls, renderer, groom revision and outfit version, then replay approved settings once with native expected guards. Stop and reassess on any mismatch or partial change. Only the writer may save when authorized. Use expectedFile and flush before handoff, reopen and verify. Record the recipe, baseline digest, decision, evidence and remaining gaps privately.

## Local runner

Use the trusted checkout root, npm ci, Node 24, Edge (or TRIAL_BROWSER=chrome), and an existing approved Petite runtime under HUMANOIT_HOME. The runner starts a fresh loopback Vite editor, temporary Projects directory, disposable browser and the standard stdio server. It grants control and capture only there. Optional hair operations and guide checks require isolated file permission. No project save or export command exists in the plan. Choose an unused editor port and one free MCP port (25867 by default or 15867). An occupied port means stop or select another free port. No daemon is needed.

```powershell
$env:HUMANOIT_HOME = 'E:\local-runtime'
$env:HUMANOIT_MCP_PORT = '25867'
node scripts/trial.mjs scripts/trial.example.json E:\private\demo fixture --port 5895
(Get-FileHash E:\private\copy.humanoit -Algorithm SHA256).Hash.ToLowerInvariant()
node scripts/trial.mjs E:\private\trial.json E:\private\review-01 E:\private\copy.humanoit --port 5895
```

Substitute your own authorized runtime root and existing private parent directory. Use a new output directory each time. Keep track of it privately. The completion summary shows timing and call counts and omits the folder path. Start from [the example](../../scripts/trial.example.json). Replace base with the lowercase SHA-256 above and replace face with the exact expected/value pairs or an empty array. The report embeds the parsed recipe for reuse. The fixture uses the default local character in memory. Version 1 accepts these optional settings, validated against native tool schemas.

| Field | Meaning |
|---|---|
| renderer | Shared set_preview input without expected, e.g. {"renderStyle":"anime","animeFace":false} |
| review | Set true for an offline landmark overlay, native material readback, diagonal gaze and a candidate bundle round trip. |
| guides | Set true to inspect existing named locks without editing hair. Also enabled by hair. |
| hair | Candidate groom_hair settings without expected, e.g. {"zone":"fringe","changes":{"hold":50}} |
| outfit | Candidate set_outfit_visibility layers, e.g. [{"id":"shirt","visible":true}] |
| garment | Existing visible sewn layer ID for contact and motion checks on both passes |

## Read the evidence

Only a successful report.json counts. Compare baseline-* and candidate-* PNGs. The runner restores baseline camera poses, verifies current camera keys and preview settings, and asserts matching reopened settings. The same source bytes supply scene lights and expression defaults. Blink, jaw and gaze channels are set explicitly. Clear raw overrides and start neutral on a copy. For legacy inputs without a hair history ID the runner generates one in memory and reuses it on reopen. Partial output on error is diagnostic only.

Head anchor displacement in mm by vertical third measures change from baseline. Counts show sampled vertices. Use a separate scan review for reference distances and visible skin coverage. For a permitted scan use humanoit_head_overview and humanoit_fit_head with guardMotion, then humanoit_verify_head on the same overview. Record reserved regional mean and p90, coverage gaps and regressions. Keep the native 101-step blink guard and extra poses. The runner reuses its projected-area test on paired samples only. Review lids against the globe, iris tracking and teeth through jaw opening.

Hair guide displacement includes settling and binding. Inspect cheek, ear, lash and collar clearance from both sides. Use humanoit_measure_hair_guides for settled named locks. Garment contact and strain describe proximity and stretch. Check neck, shoulder and hem crossings in humanoit_check_garment_motion and inspect surface-bound pieces separately. Neither diagnostic certifies collision freedom. Mark unavailable checks untested and withhold approval when relevant.

## Compare a registered reference

Add `"review":true` to the private recipe. Open review.html beside the PNGs after report.json appears. Each view has its own local image, alignment and point list. The image stays in memory. Choose a matching pose and lens first using Face → Precision → Reference and Auto Align. If the camera angle differs, withhold the measurement. This page only corrects image scale, translation and roll. Scale 1 fits the longest edge to 512 pixels, X and Y are offsets in capture pixels, positive roll rotates clockwise.

1. Match stable features away from the planned edit. Check a third point. Lock alignment before scoring. Changing alignment or replacing the image clears that view's targets.
2. Choose a landmark. The yellow point projects the editor's native surface through the recorded camera. Confirm visibility on the photo and both passes before clicking the corresponding photo location. Click again to correct it. Omit hidden, back-facing or ambiguous points. There is no depth or hair mask. Use the same visible points across passes.
3. Review regional confidence-weighted mean distances in capture pixels, baseline → candidate. High, medium and low carry weights 1, 0.5 and 0.25. Save each view's measurements privately before closing. Record the reference identity separately. Check jaw and hair silhouettes visually. These distances cannot establish identity, depth or likeness. Compare native gauges in mm separately from illustrated ink.
4. Inspect all four diagonal gazes plus partial and full blink with gaze. The lid span is a 3D landmark distance. The cheekbone probe measures the nearest lash vertex from a single landmark. Neither yields signed surface clearance. Check cheek contact and lash crossings visually. The candidate check serializes the neutral review snapshot in memory and reopens it through native project storage. Both resets require empty undo and redo stacks. Disk persistence and undo of individual operations need separate checks.

For a realistic hooded eye, check the outer fold in profile and the near lash during downward gaze. For a stylized wide eye, check the native opening first, then repeat with illustrated eyes and inspect fringe overlap. In Hair Studio check scalp binding and part at the crown. Use the existing fringe, sides or back controls for length, volume, curl, part and hold. Comb from root to tip in portrait-local mm. Inspect settled lock motion and repeat after changing a collar.

## Portable material readback v1

Each review records the same native base swatches on both passes. Skin, hair, top and shorts are editor look fields. Iris colors include left and right overrides, with null for creator textures. These are control values, even when hidden. They exclude applied fabric layers, groom dye, maps, lighting and shader effects. Preview settings carry Anime separately. No shader or project material is replaced.

Decode sRGB color once into linear working space. Keep roughness, metalness and normals as linear data. The portable convention uses perceptual roughness and tangent +Y normals. Missing scalars remain unspecified. In Blender use Principled BSDF and a tangent Normal Map node. Use metres, converting any separately supplied scattering radius from mm by dividing by 1000. For UE5 use centimetres, Base Color with sRGB on color textures only, and invert the green channel once for a DirectX normal import. Keep skin scattering, hair anisotropy and corneal refraction renderer-specific. Compare the same camera, light, exposure and display transform on a permitted fixture before drawing conclusions. UE5 mapping is guidance only.

## Review a kept pose and optional still

1. Start on a separate copy. In Animation → Library use [SOMA-X motion](../../docs/soma-motion.md) to inspect a permitted clip. Compare a fixed frame with Dynamics unchanged, keep it, then reopen before running the same recipe. Record the frame and clip identity privately. These are settled samples. Foot locking, momentum and the full clip are outside the retained pose.
2. Run the trial on that copy. Check clothing around bent joints and hair at the shoulder. Reject missing motion evidence when the target depends on it.
3. Where the optional Photo Studio extension is installed, use the sample to verify the renderer first. The active-character action goes through native posed GLB and hair permissions. Stop for any publisher decision. Never substitute a direct snapshot to bypass the prompt. Reopen the viewer after changes. Treat the viewer's framing and lighting as a separate study. Record backend, resolution, sample count and scene identity. Only compare matched renders within the same scene.
