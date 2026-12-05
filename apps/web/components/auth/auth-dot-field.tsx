"use client";

import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { useReducedMotion } from "framer-motion";
import { useEffect, useMemo, useState } from "react";
import * as THREE from "three";

/** Face color of the N mark, `public/nyumat-n.png`. */
const LOGO_PINK: [number, number, number] = [202 / 255, 75 / 255, 193 / 255];

const OPACITIES = [0.3, 0.5, 0.4, 0.6, 0.7, 0.5, 0.4, 0.6, 0.3, 0.5];
const TOTAL_SIZE = 20;
const DOT_SIZE = 6;

const VERTEX = `
precision mediump float;
uniform vec2 u_resolution;
out vec2 fragCoord;
void main(){
  gl_Position = vec4(position.xy, 0.0, 1.0);
  fragCoord = (position.xy + vec2(1.0)) * 0.5 * u_resolution;
  fragCoord.y = u_resolution.y - fragCoord.y;
}
`;

const FRAGMENT = `
precision mediump float;
in vec2 fragCoord;

uniform float u_time;
uniform float u_opacities[10];
uniform vec3 u_colors[6];
uniform float u_total_size;
uniform float u_dot_size;
uniform vec2 u_resolution;

out vec4 fragColor;

float PHI = 1.61803398874989484820459;
float random(vec2 xy) {
  return fract(tan(distance(xy * PHI, xy) * 0.5) * xy.x);
}

void main() {
  vec2 st = fragCoord.xy;
  st.x -= abs(floor((mod(u_resolution.x, u_total_size) - u_dot_size) * 0.5));
  st.y -= abs(floor((mod(u_resolution.y, u_total_size) - u_dot_size) * 0.5));

  float opacity = step(0.0, st.x);
  opacity *= step(0.0, st.y);

  vec2 st2 = vec2(int(st.x / u_total_size), int(st.y / u_total_size));
  float frequency = 5.0;
  float show_offset = random(st2);
  float rand = random(st2 * floor((u_time / frequency) + show_offset + frequency));
  opacity *= u_opacities[int(rand * 10.0)];
  opacity *= 1.0 - step(u_dot_size / u_total_size, fract(st.x / u_total_size));
  opacity *= 1.0 - step(u_dot_size / u_total_size, fract(st.y / u_total_size));

  vec3 color = u_colors[int(show_offset * 6.0)];

  float animation_speed_factor = 0.5;
  vec2 center_grid = u_resolution / 2.0 / u_total_size;
  float dist_from_center = distance(center_grid, st2);
  float timing_offset = dist_from_center * 0.01 + (random(st2) * 0.15);
  float progress = u_time * animation_speed_factor;
  opacity *= step(timing_offset, progress);
  opacity *= clamp((1.0 - step(timing_offset + 0.1, progress)) * 1.25, 1.0, 1.25);

  fragColor = vec4(color, opacity);
  fragColor.rgb *= fragColor.a;
}
`;

function DotMaterial() {
  const { size } = useThree();
  const material = useMemo(() => {
    const color = new THREE.Vector3(...LOGO_PINK);
    return new THREE.ShaderMaterial({
      vertexShader: VERTEX,
      fragmentShader: FRAGMENT,
      glslVersion: THREE.GLSL3,
      blending: THREE.CustomBlending,
      blendSrc: THREE.SrcAlphaFactor,
      blendDst: THREE.OneFactor,
      transparent: true,
      depthWrite: false,
      uniforms: {
        u_time: { value: 0 },
        u_resolution: { value: new THREE.Vector2() },
        u_total_size: { value: TOTAL_SIZE },
        u_dot_size: { value: DOT_SIZE },
        u_opacities: { value: OPACITIES },
        u_colors: {
          value: [color, color, color, color, color, color],
        },
      },
    });
  }, []);

  useEffect(() => () => material.dispose(), [material]);

  useFrame(({ clock }) => {
    material.uniforms.u_time.value = clock.getElapsedTime();
    const resolution = material.uniforms.u_resolution.value as THREE.Vector2;
    resolution.set(size.width * 2, size.height * 2);
  });

  return (
    <mesh>
      <planeGeometry args={[2, 2]} />
      <primitive object={material} attach="material" />
    </mesh>
  );
}

export function AuthDotField() {
  const reduceMotion = useReducedMotion();
  const [ready, setReady] = useState(false);

  useEffect(() => {
    setReady(true);
  }, []);

  if (!ready || reduceMotion) {
    return <div className="absolute inset-0 bg-black" />;
  }

  return (
    <div className="absolute inset-0 bg-black">
      <Canvas
        className="absolute inset-0 h-full w-full"
        gl={{
          alpha: false,
          premultipliedAlpha: false,
          powerPreference: "high-performance",
        }}
        dpr={[1, 1.5]}
      >
        <DotMaterial />
      </Canvas>
      <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/55 to-transparent" />
    </div>
  );
}
