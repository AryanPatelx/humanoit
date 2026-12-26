# Local SOMA-X motion

In Animation → Library choose **Import SOMA-X motion** and open a converted
.soma.json file. Preview starts paused at the reference T. Scrub or play.
The X (Discard preview) restores the prior pose. The clip remains available
in this session. **Keep this frame** commits one native pose to history.
Undo restores the prior pose. Save a new project to retain the kept pose.
The project does not embed or reopen the animation.

## Offline preparation

Use a separate Python environment with NumPy and SciPy. Supply a trusted
NPZ with names (78 Unicode strings including Root first), parents (78
zero-based indices), and world (frames × 78 × 4 × 4 rigid transforms,
column vectors, Y up, +Z forward, metres). Root is fixed at identity.
Include a neutral T as sample zero, before the motion. An arbitrary first
pose will give the wrong calibration. Use public SOMA-X world transforms,
not skinning matrices or model weights.

    python scripts/soma-motion.py source.npz bend.soma.json --fps 30

The output must be new. No model runtime, weights or downloads are needed
by the editor. Conversion assumes permission to use the source motion.

## Contract and limits

JSON format is "humanoit-soma-motion/1". Provide integer fps (1–60),
joints (unique case-sensitive names including Hips), and frames (two
or more samples, at most 60 seconds and 4 MiB per file). Each sample has
root (XYZ displacement of Hips from reference in metres, ±20 per axis)
and q (one unit XYZW quaternion per joint in list order). Interpolation
uses linear displacement and spherical rotation. The converter computes
inverse(parent world) × child world and expresses its change from bind in
reference world axes. The editor rebases that delta onto the selected
body's fitted T and converts it to native local channels.

Hips → pelvis, Spine1/Spine2/Chest → spine_01/03/05, Neck1/Neck2/Head →
neck_01/02/head. Left and Right Shoulder/Arm/ForeArm/Hand map to clavicle,
upperarm, lowerarm and hand. Leg/Shin/Foot/ToeBase map to thigh, calf,
foot and ball on the same side. Missing tracks use the T reference.
Other joints have no independent source channels. No transfer of finger,
face, auxiliary twist, mesh, corrective shapes or scale. No automatic
stride scaling, contact solve or foot locking. Preview bypasses the
dynamics lab to preserve the root. Expect possible sliding, intersections
and surface differences after keeping a frame. The Animation tab resumes
its normal display simulation after Keep and on reopen. Turn **Dynamics**
off in the Library to compare the authored body with the preview. This
does not edit the pose. The converter does not bake simulated tissue or
garments. Check the result before saving.

Run node --test tests/motion/soma.test.mjs for synthetic checks.
