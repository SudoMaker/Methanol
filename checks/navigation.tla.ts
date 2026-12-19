// Two Navigation API requests. Fetch and the transition callback may arrive
// separately. A superseded callback must leave the live page mounted.
let requested = 0
let first = 0
let second = 0
let live = 0
let mounts = 1
let cleanups = 0
let prepared = 0

export const visit = () => {
	if (requested === 2) return
	requested += 1
	if (requested === 1) first = 1
	else second = 1
}

export const received = (id: 1 | 2) => {
	if (id === 1 && first === 1) first = 2
	if (id === 2 && second === 1) second = 2
}

export const swap = (id: 1 | 2) => {
	if ((id === 1 ? first : second) !== 2) return
	if (id !== requested) {
		first = 5
		return
	}
	if (id === 1) first = 3
	else second = 3
	cleanups += 1
	prepared = 0
	live = id
	mounts += 1
}

export const finishPrepare = (id: 1 | 2) => {
	if ((id === 1 ? first : second) !== 3) return
	if (id === 1) first = 4
	else second = 4
	// A late setup result is disposed immediately after its owner aborts.
	if (live !== id) return
	prepared = id
}

export const oneLivePage = () => mounts === cleanups + 1 && mounts <= 3
export const newestCommitWins = () => second < 3 || live === 2
export const noRetiredResources = () => prepared === 0 || prepared === live
