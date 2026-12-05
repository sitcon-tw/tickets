"use client";

import Galaxy from "@/components/reactbits/Galaxy";
import { useTheme } from "next-themes";

/**
 * SITCON 2027 page backdrop, built from the key visual's own elements: a starfield with four-point flares (React Bits
 * Galaxy), halftone-ring nebulae, dashed orbits with hollow ring nodes, halftone planets and a hidden "42" in the orbit
 * coordinates (the guide: 42 can appear in 軌道座標、隱藏編碼).
 *
 * Styling lives in theme.css under `.sitcon27-backdrop`. Light mode renders the same elements as an ink "sketch", after
 * the guide's pencil-drawing version of the key visual.
 *
 * Everything is still: the starfield shader draws one frame (and again only on resize or a light/dark switch), and the
 * orbits and planets do not move. A moving backdrop made the page janky on phones, for motion visitors barely notice.
 */

const STAR_COLORS = ["#a3d5ff", "#c5b5ff", "#ff82c0", "#fff3e3", "#168bee"];

type Orbit = { cx: number; cy: number; rx: number; ry: number; tilt: number; nodes: number[]; label?: { at: number; text: string } };

// In a 1600 × 900 viewBox, sliced to cover the viewport. Node positions are angles along each ellipse, in degrees.
const ORBITS: Orbit[] = [
	{ cx: 1180, cy: 260, rx: 620, ry: 210, tilt: -14, nodes: [200, 236, 318], label: { at: 236, text: "RA 04h42m · DEC +42°" } },
	{ cx: 980, cy: 520, rx: 760, ry: 260, tilt: 9, nodes: [152, 172, 20], label: { at: 172, text: "0x2A" } },
	{ cx: 300, cy: 720, rx: 520, ry: 170, tilt: -22, nodes: [290, 330], label: { at: 330, text: "42.4242 ly" } }
];

function pointOn(o: Orbit, deg: number) {
	const t = (deg * Math.PI) / 180;
	const x = o.rx * Math.cos(t);
	const y = o.ry * Math.sin(t);
	const a = (o.tilt * Math.PI) / 180;
	return { x: o.cx + x * Math.cos(a) - y * Math.sin(a), y: o.cy + x * Math.sin(a) + y * Math.cos(a) };
}

export default function Sitcon2027Backdrop() {
	const { resolvedTheme } = useTheme();
	const light = resolvedTheme === "light";

	return (
		<div className="sitcon27-backdrop" aria-hidden="true">
			<Galaxy
				className="sitcon27-galaxy"
				transparent
				lightMode={light}
				starColors={STAR_COLORS}
				density={0.9}
				starSize={1}
				flareIntensity={1.4}
				twinkleIntensity={0.6}
				glowIntensity={0.25}
				saturation={0.6}
				speed={0.35}
				starSpeed={0.15}
				rotationSpeed={0.015}
				mouseInteraction={false}
				mouseRepulsion={false}
				clickWarp={false}
				intro={false}
				disableAnimation
			/>

			<div className="sitcon27-halftone sitcon27-halftone-a" />
			<div className="sitcon27-halftone sitcon27-halftone-b" />

			<svg className="sitcon27-orbits" viewBox="0 0 1600 900" preserveAspectRatio="xMidYMid slice">
				{ORBITS.map((o, i) => {
					const labelPoint = o.label && pointOn(o, o.label.at);
					return (
						<g key={i}>
							<ellipse cx={o.cx} cy={o.cy} rx={o.rx} ry={o.ry} transform={`rotate(${o.tilt} ${o.cx} ${o.cy})`} className="sitcon27-orbit-path" />
							{o.nodes.map(deg => {
								const p = pointOn(o, deg);
								return <circle key={deg} cx={p.x} cy={p.y} r={deg === o.label?.at ? 7 : 5} className="sitcon27-orbit-node" />;
							})}
							{o.label && labelPoint && (
								<text x={labelPoint.x + 14} y={labelPoint.y - 12} className="sitcon27-orbit-label">
									{o.label.text}
								</text>
							)}
						</g>
					);
				})}
			</svg>

			{/* Halftone planets from the key visual. Decorative, so plain <img> without next/image optimisation. */}
			{/* eslint-disable-next-line @next/next/no-img-element */}
			<img src="/themes/sitcon-2027/elements/planet-a.webp" alt="" className="sitcon27-planet sitcon27-planet-a" />
			{/* eslint-disable-next-line @next/next/no-img-element */}
			<img src="/themes/sitcon-2027/elements/planet-b.webp" alt="" className="sitcon27-planet sitcon27-planet-b" />
			{/* eslint-disable-next-line @next/next/no-img-element */}
			<img src="/themes/sitcon-2027/elements/planet-c.webp" alt="" className="sitcon27-planet sitcon27-planet-c" />
			{/* eslint-disable-next-line @next/next/no-img-element */}
			<img src="/themes/sitcon-2027/elements/moon.webp" alt="" className="sitcon27-moon" />
		</div>
	);
}
