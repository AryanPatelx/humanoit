# Photo Studio for local Petite sessions

This experimental source-only viewer renders the current editable character without a manual model download. The regular editor, Companion and public web builds do not enable it.

## Start

Use the repository's normal development setup and authorized local Petite assets. From the repository root, run the following commands once for dependencies and tests.

```sh
npm ci --ignore-scripts --prefix photo-studio
node --test photo-studio/photo.test.mjs
```

Start with `node photo-studio/start.mjs`. Open http://127.0.0.1:5952/editor in a WebGPU-capable browser. Keep the server on loopback and use only trusted projects. Stop the server to return to the usual workflow. The main editor keeps its own Three.js version.

1. Open **Export → Photo Studio**. The editor uses its standard posed GLB operation including publisher and hair permissions. Cancel to stop before transfer. Restricted characters require the same permissions as a manual GLB. No terms are accepted automatically.
2. Drag to orbit. Release to progressively trace 48 samples at 512 or 1024 pixels. Choose **Portrait** or **Full figure** to reset the view, then **Save preview** for a PNG. The viewer does not save or modify the project. Return to the editor and reopen to refresh the snapshot.
3. The embedded GLB stays in browser memory for preview. There is no external render service. If WebGPU fails, return to the editor and choose **Viewport image**. A still needs an initialized preview.

## Optional local still

Before starting, set the process environment variable `HUMANOIT_PHOTO_BLENDER` to the absolute path of a trusted installed Blender 4.5 executable. Optionally set `HUMANOIT_PHOTO_GPU` to the exact NVIDIA device name. Otherwise the first OptiX device is selected. No installer runs.

**Render OptiX still** sends the posed GLB and camera to the local server. Blender runs offline with factory settings, auto-execution disabled, four threads, four bounces and 64 samples. Its log must confirm OptiX. On failure or cancellation the preview remains available. Only one job can run at a time. The worker uses a fresh temporary directory for the GLB, view and PNG and removes it after the job. A process or machine crash can leave temporary files. No caller-specified paths are accepted. The request limit is 192 MB, with embedded PNG or JPEG images, a single binary buffer and no animation. These checks are not a sandbox for hostile models.

## Portability and limits

The experimental WebGPU path tracer uses GPU compute. The browser chooses the adapter. No RT-core use is established for this path. Local Cycles uses a separate OptiX device. Do not infer adapter choice from the installed graphics card.

The shared contract is posed glTF in metres, Y up, sRGB base color, linear roughness (green) and metalness (blue), and tangent-space normal maps. Both views use a square 31-degree camera, black environment and the three directional lights in `contract.js`. Blender converts (x,y,z) to (x,-z,y), uses Standard color management and reads the glTF materials through its importer. The browser and Cycles differ in BRDF, exposure response, transparency and sampling. At 48 samples fine hair and shadows can show aliasing and grain. Eye names or material labels guide portrait framing, with an upper-body estimate as fallback. Unlabelled scenery, unusual poses and nonhuman proportions can defeat that estimate.

Custom GLSL, physical skin diffusion, eye layers, groom curves, cloth dynamics and Anime grading do not transfer faithfully. Keep the editor for styled looks. For a future cross-engine material contract, carry explicit IOR, skin RGB scattering distances in millimetres, separate cornea and iris, and strand tangent and opacity. In Cycles use Principled Random Walk with millimetres converted to metres. In UE5 import at 100 cm per metre, disable sRGB for scalar maps, convert the tangent normal green channel once for DirectX, and configure Subsurface Profile, Eye and Hair materials with matching light directions and manual exposure. Those translations and UE5 parity are unverified.

## Regression checks

Use an original clothed test scene with visible eyes, a floor and a tall backdrop. Verify that a face is visible, orbit invalidates Save, refinement resumes on release, and a local still frames the same subject. Close during startup, cancel a still and reopen. Separately edit an unsaved project and cancel at its native publisher prompt. Compare the before and after project snapshots and check that no viewer request or file download occurred. Do not use restricted assets as fixtures.
