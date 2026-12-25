/**
 * 体积光束（Volumetric God Rays）：
 * 1. 大礼物盒掀盖/炸开时从盒口涌出的柔和金色光柱；
 * 2. 树顶星点亮时背后短暂绽放的放射圣光。
 */
import * as THREE from 'three';
import { STAR_Y, WATER_Y } from './particles.ts';

const coneVert = /* glsl */ `
varying vec2 vUv;
varying vec3 vN, vV;
void main() {
  vUv = uv;
  vec4 w = modelMatrix * vec4(position, 1.0);
  vN = normalize(mat3(modelMatrix) * normal);
  vV = normalize(cameraPosition - w.xyz);
  gl_Position = projectionMatrix * viewMatrix * w;
}
`;

const coneFrag = /* glsl */ `
uniform float uTime, uI;
uniform vec3 uColor;
varying vec2 vUv;
varying vec3 vN, vV;
void main() {
  float h = vUv.y; /* 0 底部，1 顶部 */
  float edge = pow(max(0.0, abs(dot(normalize(vN), normalize(vV)))), 1.6);
  float streak = 0.65 + 0.35 * sin(vUv.x * 37.699 + uTime * 0.45) * sin(vUv.x * 18.85 - uTime * 0.25);
  float vFade = smoothstep(0.0, 0.14, h) * pow(max(0.0, 1.0 - h), 1.55);
  float a = edge * streak * vFade * uI;
  gl_FragColor = vec4(uColor * a, a);
  #include <colorspace_fragment>
}
`;

const starVert = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv * 2.0 - 1.0;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const starFrag = /* glsl */ `
uniform float uTime, uI;
uniform vec3 uColor;
varying vec2 vUv;
void main() {
  float r = length(vUv);
  if (r > 1.0) discard;
  float ang = atan(vUv.y, vUv.x);
  float rays = pow(0.5 + 0.5 * sin(ang * 10.0 + uTime * 0.35), 4.0) * 0.65 + pow(0.5 + 0.5 * sin(ang * 6.0 - uTime * 0.2), 3.0) * 0.35;
  float fall = exp(-r * 3.1) * smoothstep(1.0, 0.35, r);
  float a = fall * (0.28 + rays * 0.9) * uI;
  gl_FragColor = vec4(uColor * a, a);
  #include <colorspace_fragment>
}
`;

export class GodRays {
  readonly boxMesh: THREE.Mesh<THREE.CylinderGeometry, THREE.ShaderMaterial>;
  readonly starMesh: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;

  constructor() {
    // 敞口倒锥：下窄上宽，代表从盒口向外散射的光柱
    const cone = new THREE.CylinderGeometry(2.6, 0.85, 7.2, 32, 1, true);
    cone.translate(0, 3.6, 0);
    this.boxMesh = new THREE.Mesh(
      cone,
      new THREE.ShaderMaterial({
        uniforms: { uTime: { value: 0 }, uI: { value: 0 }, uColor: { value: new THREE.Color('#ffcb77') } },
        vertexShader: coneVert,
        fragmentShader: coneFrag,
        transparent: true,
        depthTest: false,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        premultipliedAlpha: true,
        side: THREE.DoubleSide,
      }),
    );
    this.boxMesh.renderOrder = 2;
    this.boxMesh.visible = false;

    this.starMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(7.2, 7.2),
      new THREE.ShaderMaterial({
        uniforms: { uTime: { value: 0 }, uI: { value: 0 }, uColor: { value: new THREE.Color('#ffd384') } },
        vertexShader: starVert,
        fragmentShader: starFrag,
        transparent: true,
        depthTest: false,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        premultipliedAlpha: true,
      }),
    );
    this.starMesh.position.set(0, STAR_Y, -0.2);
    this.starMesh.renderOrder = 2;
    this.starMesh.visible = false;
  }

  update(time: number, boxY: number, boxIntensity: number, starIntensity: number, camera: THREE.PerspectiveCamera, tint: THREE.Color) {
    this.boxMesh.position.set(0, WATER_Y + 1.9 + boxY, 0);
    this.boxMesh.material.uniforms.uTime!.value = time;
    this.boxMesh.material.uniforms.uI!.value = boxIntensity;
    this.boxMesh.visible = boxIntensity > 0.005;

    this.starMesh.quaternion.copy(camera.quaternion);
    this.starMesh.material.uniforms.uTime!.value = time;
    this.starMesh.material.uniforms.uI!.value = starIntensity;
    (this.starMesh.material.uniforms.uColor!.value as THREE.Color).copy(tint);
    this.starMesh.visible = starIntensity > 0.005;
  }
}
