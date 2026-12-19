// src/client/sw.js, withManifestLock. Two independent worker requests using
// the same database name. Same-worker calls share the pending promise.
// 0 = idle, 1 = waiting, 3 = warming, 4 = settled (including rejection).
let lease = 0
let first = 0
let second = 0

export const requestFirst = () => {
	if (first === 0) first = 1
}
export const requestSecond = () => {
	if (second === 0) second = 1
}
export const grantFirst = () => {
	if (first !== 1 || lease !== 0) return
	lease = 1
	first = 3
}
export const grantSecond = () => {
	if (second !== 1 || lease !== 0) return
	lease = 2
	second = 3
}
export const settleFirst = () => {
	if (first !== 3) return
	first = 4
	lease = 0
}
export const settleSecond = () => {
	if (second !== 3) return
	second = 4
	lease = 0
}

export const exclusive = () => first !== 3 || second !== 3
export const ownership = () => (first === 3) === (lease === 1) && (second === 3) === (lease === 2)
