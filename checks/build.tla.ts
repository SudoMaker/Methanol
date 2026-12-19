// src/build-system.js, src/workers/build-pool.js and src/main.js.
// Each of two workers answers once per stage or fails. Stages 1..4 are
// setPages, compile, sync and render. Only a completed render can be bundled.
let stage = 1
let first = 0
let second = 0
let failed = false
let bundled = false
let written = false

export const reply = (worker: 1 | 2, error: boolean) => {
	if (stage > 4 || failed) return
	if ((worker === 1 ? first : second) === stage) return
	if (error) {
		failed = true
	} else {
		if (worker === 1) first = stage
		else second = stage
		if (first === stage && second === stage) stage += 1
	}
}
export const bundle = () => {
	if (stage !== 5 || failed) return
	bundled = true
}
export const rewrite = () => {
	if (!bundled) return
	written = true
}
export const stagesOrdered = () => first >= stage - 1 && second >= stage - 1
export const noPartialOutput = () => !written || (bundled && !failed && first === 4 && second === 4)
