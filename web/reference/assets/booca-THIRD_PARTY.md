# Parts by others

| Part | Where | Source | Licence |
|---|---|---|---|
| three.js r180 (with GLTFLoader, GLTFExporter, KTX2Loader and their helpers) | `app/lib/` | [three.js authors](https://github.com/mrdoob/three.js), copyright 2010-2025 | MIT, text in `app/lib/LICENSE-three.txt` |
| ktx-parse, comes with three.js | `app/lib/addons/libs` | [Don McCurdy](https://github.com/donmccurdy/KTX-Parse), copyright 2020 | MIT, text in `app/lib/LICENSE-ktx-parse.txt` |
| zstddec with Zstandard, comes with three.js | `app/lib/addons/libs` | [Don McCurdy](https://github.com/donmccurdy/zstddec-wasm); [Zstandard](https://github.com/facebook/zstd), Meta Platforms, Inc. and affiliates | MIT and BSD 3-Clause, texts in `app/lib/LICENSE-zstddec.txt` |
| MediaPipe Pose Landmarker and Holistic Landmarker | `app/mp/` | [Google, MediaPipe authors](https://github.com/google-ai-edge/mediapipe) | Apache 2.0, text in `app/mp/LICENSE.txt`. Files renamed. Changed in `vision_bundle.js`: the library collected usage statistics (system, version, kind of task, running times, no pictures) and sent them to Google every minute; this is switched off |
| Barlow and Archivo typefaces | `app/lib/fonts` | The Barlow Project Authors, The Archivo Project Authors | SIL Open Font License 1.1, texts beside the files |
| Body the skin is based on, bones of the skeleton | `app/a/haut`, `app/a/skelett` | Blender Studio, Human Base Meshes (skeleton by Paul Kotelevets) | CC0 |
| Horse body, reshaped | `app/a/pferd` | ["FREE Horse 3D model"](https://sketchfab.com/3d-models/free-horse-3d-model-e4ebd72418bb4256b04d0adca6324cdd) by DinoReplicas, Sketchfab | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Changed: welded, withers raised, refined, joints, saddle, bridle, mane and tail added |
| Motion recordings | parts of about 170 motions | mocap.cs.cmu.edu, created with funding from NSF EIA-0196217, BVH version by B. Hahne | free for research and commercial projects; please do not sell the recordings themselves as data |
| Pedalling | cycling motions | "Dataset of Motion Capture of Cyclists", Kyriakou, Chrysanthou, Kyriakou 2024, [Zenodo 10668611](https://zenodo.org/records/10668611) | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Changed: transferred to our figure |
| Mean steps in running and walking | running and Nordic walking | Fukuchi et al. 2017 and 2018, figshare 4543435 and 5722711 | CC BY 4.0 |
| Muscle course in running | values | Santuz et al., [Zenodo 6655800](https://zenodo.org/records/6655800) | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) |
| Karate roundhouse kick | values | Garcia, [Zenodo 25569984](https://zenodo.org/records/25569984) | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) |
| Squat and lunge | used as a comparison | [Zenodo 19720803](https://zenodo.org/records/19720803) | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) |
| Segment lengths of the spine | `app/js/skelett_lage.js` | Liebsch, Wilke et al. 2025, [doi 10.1002/jsp2.70052](https://doi.org/10.1002/jsp2.70052) | CC BY |
| Musculoskeletal model, used for calculating only | not included, only our results | MyoFullBody from [myo_sim](https://github.com/MyoHub/myo_sim) (MyoHub), calculated with [MuJoCo](https://mujoco.org) and [OSQP](https://osqp.org) | Apache 2.0 |
| Bone measurements, used as a ruler only | not included | BodyParts3D, The Database Center for Life Science | CC BY 4.0 |
| Python packages for AllSports MCP | installed by you, not included | mcp, numpy, scipy; Playwright for pictures | MIT, BSD, BSD, Apache 2.0 |

**Muscle figures (man and woman):** reference pictures generated through ElevenLabs (image model: OpenAI's gpt-image), 3D models generated with Meshy AI, both on paid plans, then reworked: joints, muscle zones, weights, motions. The woman's build was checked against ANSUR II (US Army 2012, public domain); an auxiliary net for her comes from Human Base Meshes, Blender Studio (CC0). Her muscle values come from studies with women where there are any, otherwise from the model with her build.

**Studies:** only facts such as measured values, angles and times are taken from papers, always with a source. No text, figures or tables are copied. The full list is in SOURCES.md. A few values were read from published diagrams.

**Our own work:** all clothes, shoes, gloves, balls, bats, machines, boats, vehicles and stages, the raft, the cloth simulation and the AllSports MCP. No motion comes from a commercial animation library.

**Credit line for the recordings:** The data used in this project was obtained from mocap.cs.cmu.edu. The database was created with funding from NSF EIA-0196217.
