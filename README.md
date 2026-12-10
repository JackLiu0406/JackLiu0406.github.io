# Dingsheng (Jack) Liu

Personal website: **https://jackliu0406.github.io**

## Papers

- **RoboPRO: A Perturbation-Resilient and Obstacle-Aware Benchmark for Robotic Manipulation**, under review at ICRA 2027. [Paper](https://arxiv.org/abs/2611.26971), [project page](https://robopro-bench.github.io/RoboPRO/), [code](https://github.com/robopro-bench/RoboPRO)
- **Spatial Grafting: Grounding 3D Features for Flow-Matching Robot Policies**, under review at ICLR 2027. [Paper](https://arxiv.org/abs/2609.35249)
- **Learning to Anticipate Physical Failures via Agentic Adversarial Harness**, CoRL 2026 Late-Breaking Results. [Project page](https://a2h-robot.github.io)

## About this repo

Plain static site served by GitHub Pages, with no build step.

- `index.html`: all the content
- `style.css`: the look
- `arm.js`: the point-cloud robot arm and video playback
- `cannon.js`: the physics engine ([cannon-es](https://github.com/pmndrs/cannon-es), MIT)
- `page.js`: the light/dark button and the Token bonfire chart
- `usage.py`, `usage.json`: daily AI token counts for the chart (counts only)
- `sw.js`: makes returning visitors always get the latest version
- `assets/`: videos, images, CV PDF
