# Private fitting room

Run from the repository root in Node 24. The lead needs the installed local character packages used by the Epic body solver. Use a saved copy of the approved wearer. Keep the project, packet, pieces and outputs in a private directory outside every checkout and synced folder. The packet includes the wearer's full body geometry. Never commit, publish or upload it.

```sh
work="$HOME/PrivateFit"
node scripts/fit/room.mjs packet "$work/model.humanoit" "$work/body.json"
node scripts/fit/room.mjs render "$work/body.json" "$work/pass1" "$work/shirt.garment.json" "$work/belt.garment.json"
node scripts/fit/room.mjs render "$work/body.json" "$work/detail1" "$work/shirt.garment.json" --ids=shirt --angles=0,45,90,180 --view=0,1200,0,600
```

Create the private parent directory first. Each output must be new. The CLI reads local files without starting a server or contacting the editor. Generate one packet per wearer revision and point all local workers at that same file. Compare the packet `id` with `body` in each output's `inspection.json`. Regenerate after body or solver changes.

## Author against version 1

The packet uses the editor's neutral spread-arm fittingPose. Coordinates are world millimetres, +Y up, +Z forward, +X toward the wearer's left. `positions` is flat XYZ and `indices` contains zero-based triangle triples. Each joint has `name`, `xyz` and world quaternion `xyzw`. Dimensions include bounding-box `min`, `max`, `size`, solver `stature` and `waistY`. Each horizontal section every 20 mm stores `y` and flat `segments` in x1,z1,x2,z2 order. Segments are unsorted and include all intersecting limbs. Use triangles for finer measurements.

Provide one or more .garment.json wardrobe envelopes with unique item IDs. The command cuts projectGarment (absolute XYZ mm), projectShoes and projectProp (their usual local frames). It draws all supplied pieces regardless of visibility unless filtered by comma-separated IDs. For example, a tiny synthetic test panel uses

```json
{"version":1,"items":[{"id":"shirt","type":"projectGarment","geometry":{"version":1,"parts":[{"region":"panel","positions":[-100,1100,220,100,1100,220,0,1300,220],"indices":[0,1,2]}]}}]}
```

## Convert one GLB part

Turn one primitive of a local GLB into a `.garment.json` for import or replacement. List its
`id` and `partId` first. Keep the source and the output outside every checkout.

```sh
node scripts/inspect-glb.mjs < "$work/model.glb"
node scripts/inspect-glb.mjs '{"offset":8}' < "$work/model.glb"
node scripts/fit/rigid-parts.mts "$work/model.glb" node:0/primitive:0 PART_ID head "Crown" "$work/crown.garment.json"
```

The inspector lists 8 rows per page. A null `partId` means the file has images, animation, extensions, a
non-triangle primitive or no default scene, and cannot be converted.

The arguments are the source, both ids, a joint or `garment`, a label of up to 80 characters and a new
output file. A joint (`head`, `neck_01`, `spine_03`, `pelvis`, `hand_l`, `hand_r`, `foot_l` or
`foot_r`) writes a rigid `projectProp`. Author it around that joint for a 169 cm wearer, since it scales
with stature. Its axes are the world axes of the fitting pose, not the joint's rotation. `garment` writes a
fitted `projectGarment` in the absolute spread-arm frame above. Author the GLB in metres, +Y up and +Z
forward. Node transforms are applied and the packet is written in millimetres.

Geometry, UV0, flat colour, metalness and roughness carry over. Normals do not, and the native woven finish
applies. Limits are 40,000 vertices, 80,000 triangles, 128 MiB, 2 m from the origin on each axis and UVs
within ±100. The command refuses textures, transparent or emissive materials, vertex colours, skins, morph
targets, sparse accessors, extensions, degenerate triangles, clothing labels on a joint and a `partId` from
older bytes. Then import the file, or replace a fitted layer as below.

## Replace a fitted layer

In **Clothing → Outfit**, select the layer, then choose **Import → Replace selected mesh**.
Use one local `.garment.json` containing the same kind of fitted mesh. A `projectProp` must use
the same joint and local frame. A `projectGarment` must use the spread-arm frame above.
The packet supplies the geometry, UVs and region materials, including dye and texture maps.
The slot keeps its ID, name, order, visibility and rigid fit or Studio base coverage.

Cancel to keep the outfit. If the selected layer changes during import, check the selection
and try again. Use Undo for the entire swap. Save a copy and reopen it to compare the fit in motion.
This replaces the full selected layer. It cannot cut a region from a fused mesh.

## Inspect

Default 1280 px orthographic PNGs use the wearer's bounds alone. Positive yaw moves the camera from front toward +X. Use the same `--view=x,y,z,span` in mm for every detail comparison. Increase span to include oversized pieces. The report records each piece's bounds and triangle count plus the camera and angles.

Use these opaque flat-shaded cuts for geometry, registration and rough overlap checks. The tool omits stretch contact correction, drape, motion, base coverage, hair, material maps and Studio lighting. It cannot certify clearance, construction or photographic fidelity. Follow the clothing guide for final editor review.
