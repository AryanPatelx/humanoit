# Compare four looks on the Petite base

Start with a fresh, editable **Petite** project and keep it as the fifth, unchanged reference. Each example below changes face and body proportions in one edit. Use the editor sliders manually or pass one JSON block as the arguments to `humanoit_set_controls` through any connected client. These synthetic examples contain only control values. They require no mesh import, rig generation, capture or file permission.

| Example | Compare against Petite |
| --- | --- |
| [Long and angular](#long-and-angular) | Higher pelvis, narrower face and more prominent bridge |
| [Broad and square](#broad-and-square) | Wider shoulders, heavier brow and wider jaw |
| [Round and compact](#round-and-compact) | Lower pelvis, shorter arms and fuller cheeks |
| [Stylized stress test](#stylized-stress-test) | Large head, narrow shoulders and enlarged eyes near the control limits |

## Apply and check one example

1. Pause motion. Keep pose, camera distance, lighting, hair and outfit constant. Use the native face with the Anime face overlay off.
2. With editor control enabled, pass the example's IDs to `humanoit_list_controls`, for example `{"ids":["proportion.head","face.eyeSize"]}`. Check **all** requested controls before writing. Each must be editable, in range for the proposed value and currently at zero. Face values are slider units. The body widths, lengths and sizes below are percentage adjustments. Pelvis and knee height shifts are in millimetres.
3. Submit the whole block once. Every `expected` checks a specific starting value. A zero match does not identify the project or its rig. If the base differs, a control is missing or locked, or the editor reports stale values, stop and recheck the project. Keep other rigs' mappings separate and verify their controls and units independently.
4. Read back the same IDs and compare with `value`. Check front and profile, then blink and bend the knees. Look for eyelid gaps, neck compression, hand contact and clothing intersections. Restore the original pose and expression before comparing silhouettes. A successful edit alone cannot establish animation quality.
5. For a repeatable undo check, undo immediately after applying, before making any other edits. One Undo should restore every listed control to zero. To keep a result, save a separate project in the editor and verify the values after reopening. Start the next example from fresh Petite.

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
