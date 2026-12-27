# Compare four looks on the Petite base

Start each example from a fresh, editable **Petite** project. Keep an unchanged Petite as the fifth look for comparison. The examples contain only synthetic face and body control values. Applying them requires no mesh import or rig generation.

| Example | Compare against Petite |
| --- | --- |
| [Long and angular](#long-and-angular) | Higher pelvis, narrower face and more prominent bridge |
| [Broad and square](#broad-and-square) | Wider shoulders, heavier brow and wider jaw |
| [Round and compact](#round-and-compact) | Lower pelvis, shorter arms and fuller cheeks |
| [Stylized stress test](#stylized-stress-test) | Large head, narrow shoulders and enlarged eyes near the control limits |

## Apply and check one example

If motion preview is active, press **Esc** to restore the project pose. Keep pose, camera distance, lighting, hair and outfit constant. Use the native face with the Anime face overlay off. Face values are slider units. Body widths, lengths and sizes below are percentage adjustments to the fitted identity before posing. Pelvis and knee height shifts are in millimetres.

**Manual sliders.** Use **Body > Params > Proportions** for body controls, **Face > Shape** for facial features and **Eyes > Shape > Eye shape · both sides** for eyes. Keep face balance **Off** so Auto does not adjust other features. Set each listed control to its `value`. Manual changes have separate undo steps. To keep the look, use **Save As** with a new name and check the values after reopening. To start over, open a fresh Petite.

**MCP batch.** Enable editor control. Applying a batch needs neither viewport capture nor project file access.

1. Pass all IDs in the chosen example to `humanoit_list_controls`. A two-ID request looks like `{"ids":["proportion.head","face.eyeSize"]}`. Check that each control is editable, starts at zero and accepts its proposed value. Stop if the project, controls or ranges differ. Other rigs need their own verified mappings and units.
2. Pass the whole JSON block once to `humanoit_set_controls`. Each `expected` checks the starting value of one control. Matching values alone cannot identify the project or rig. If a batch is rejected, recheck the base and read the controls again.
3. Read back the same IDs and compare them with `value`. Before any other edits, choose one path.
   - **Check Undo.** Use Undo once and verify that every listed control returns to zero. Reapply the batch on the verified baseline if you also want to keep it.
   - **Keep the look.** Use **Save As** in the editor with a new name. Reopen the copy and verify the listed values.

**Visual review.** On a separate copy of the look, check front and profile, then blink and bend the knees. Look for eyelid gaps, neck compression, hand contact and clothing intersections. Restore the original pose and expression before comparing silhouettes. A successful edit alone cannot establish animation quality.

## Long and angular

```json
{
  "changes": [
    {"id":"proportion.head","expected":0,"value":-10},
    {"id":"proportion.headWidth","expected":0,"value":-5},
    {"id":"proportion.shoulder","expected":0,"value":-10},
    {"id":"proportion.neck","expected":0,"value":-12},
    {"id":"proportion.waist","expected":0,"value":-15},
    {"id":"proportion.hip","expected":0,"value":-10},
    {"id":"proportion.upper","expected":0,"value":-15},
    {"id":"proportion.arm","expected":0,"value":10},
    {"id":"proportion.pelvisY","expected":0,"value":52},
    {"id":"proportion.kneeY","expected":0,"value":32},
    {"id":"proportion.thigh","expected":0,"value":-15},
    {"id":"proportion.calf","expected":0,"value":-13},
    {"id":"face.faceWidth","expected":0,"value":-65},
    {"id":"face.temples","expected":0,"value":-30},
    {"id":"face.eyeSize","expected":0,"value":-18},
    {"id":"face.eyeTilt","expected":0,"value":35},
    {"id":"face.cheekbone","expected":0,"value":60},
    {"id":"face.cheekVolume","expected":0,"value":-55},
    {"id":"face.noseWidth","expected":0,"value":-45},
    {"id":"face.bridge","expected":0,"value":62},
    {"id":"face.noseLength","expected":0,"value":50},
    {"id":"face.noseDepth","expected":0,"value":40},
    {"id":"face.chinLength","expected":0,"value":65},
    {"id":"face.chinWidth","expected":0,"value":-36},
    {"id":"face.jawWidth","expected":0,"value":-35},
    {"id":"face.mouthWidth","expected":0,"value":-25}
  ]
}
```

## Broad and square

```json
{
  "changes": [
    {"id":"proportion.head","expected":0,"value":-5},
    {"id":"proportion.headWidth","expected":0,"value":12},
    {"id":"proportion.neck","expected":0,"value":20},
    {"id":"proportion.shoulder","expected":0,"value":18},
    {"id":"proportion.chest","expected":0,"value":24},
    {"id":"proportion.waist","expected":0,"value":18},
    {"id":"proportion.hip","expected":0,"value":6},
    {"id":"proportion.upper","expected":0,"value":28},
    {"id":"proportion.lower","expected":0,"value":22},
    {"id":"proportion.thigh","expected":0,"value":20},
    {"id":"proportion.calf","expected":0,"value":18},
    {"id":"proportion.pelvisY","expected":0,"value":-35},
    {"id":"proportion.kneeY","expected":0,"value":-22},
    {"id":"face.faceWidth","expected":0,"value":75},
    {"id":"face.browHeight","expected":0,"value":-48},
    {"id":"face.browDepth","expected":0,"value":78},
    {"id":"face.eyeSize","expected":0,"value":-35},
    {"id":"face.eyeOpen","expected":0,"value":-22},
    {"id":"face.cheekVolume","expected":0,"value":-25},
    {"id":"face.bridge","expected":0,"value":48},
    {"id":"face.noseWidth","expected":0,"value":60},
    {"id":"face.noseDepth","expected":0,"value":32},
    {"id":"face.jawWidth","expected":0,"value":85},
    {"id":"face.chinWidth","expected":0,"value":80},
    {"id":"face.chinLength","expected":0,"value":30},
    {"id":"face.mouthWidth","expected":0,"value":45}
  ]
}
```

## Round and compact

```json
{
  "changes": [
    {"id":"proportion.head","expected":0,"value":12},
    {"id":"proportion.headWidth","expected":0,"value":6},
    {"id":"proportion.neck","expected":0,"value":6},
    {"id":"proportion.shoulder","expected":0,"value":-4},
    {"id":"proportion.waist","expected":0,"value":25},
    {"id":"proportion.hip","expected":0,"value":26},
    {"id":"proportion.thigh","expected":0,"value":26},
    {"id":"proportion.calf","expected":0,"value":16},
    {"id":"proportion.arm","expected":0,"value":-14},
    {"id":"proportion.pelvisY","expected":0,"value":-52},
    {"id":"proportion.kneeY","expected":0,"value":-35},
    {"id":"face.faceWidth","expected":0,"value":52},
    {"id":"face.eyeSize","expected":0,"value":45},
    {"id":"face.eyeSpace","expected":0,"value":34},
    {"id":"face.eyeTilt","expected":0,"value":-20},
    {"id":"face.cheekVolume","expected":0,"value":85},
    {"id":"face.bridge","expected":0,"value":-42},
    {"id":"face.noseLength","expected":0,"value":-54},
    {"id":"face.noseWidth","expected":0,"value":25},
    {"id":"face.jawWidth","expected":0,"value":-12},
    {"id":"face.chinLength","expected":0,"value":-62},
    {"id":"face.upperLip","expected":0,"value":58},
    {"id":"face.lowerLip","expected":0,"value":48}
  ]
}
```

## Stylized stress test

```json
{
  "changes": [
    {"id":"proportion.head","expected":0,"value":35},
    {"id":"proportion.headWidth","expected":0,"value":0},
    {"id":"proportion.neck","expected":0,"value":-26},
    {"id":"proportion.shoulder","expected":0,"value":-22},
    {"id":"proportion.upper","expected":0,"value":-22},
    {"id":"proportion.lower","expected":0,"value":-16},
    {"id":"proportion.chest","expected":0,"value":-17},
    {"id":"proportion.waist","expected":0,"value":-24},
    {"id":"proportion.hip","expected":0,"value":-10},
    {"id":"proportion.pelvisY","expected":0,"value":65},
    {"id":"proportion.kneeY","expected":0,"value":55},
    {"id":"proportion.arm","expected":0,"value":-8},
    {"id":"proportion.calf","expected":0,"value":-18},
    {"id":"proportion.ankle","expected":0,"value":-20},
    {"id":"face.eyeSize","expected":0,"value":100},
    {"id":"face.eyeWidth","expected":0,"value":62},
    {"id":"face.eyeOpen","expected":0,"value":54},
    {"id":"face.eyeTilt","expected":0,"value":32},
    {"id":"face.eyeSpace","expected":0,"value":45},
    {"id":"face.forehead","expected":0,"value":48},
    {"id":"face.browHeight","expected":0,"value":62},
    {"id":"face.jawWidth","expected":0,"value":-95},
    {"id":"face.chinWidth","expected":0,"value":-60},
    {"id":"face.chinLength","expected":0,"value":-50},
    {"id":"face.noseLength","expected":0,"value":-68},
    {"id":"face.noseDepth","expected":0,"value":-55},
    {"id":"face.noseWidth","expected":0,"value":-63},
    {"id":"face.bridge","expected":0,"value":-54},
    {"id":"face.mouthWidth","expected":0,"value":-38},
    {"id":"face.cheekbone","expected":0,"value":28}
  ]
}
```
