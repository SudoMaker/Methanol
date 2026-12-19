// src/dev-server.js, prebuildHtmlCache and handlePageUpdate. One initial worker
// snapshot, one route and at most one completed edit. A replacement context
// changes the token, while updatePageEntry mutates the same page in place.
let source = 0
let context = 0
let epoch = 0
let snapshot = -1
let token = -1
let compileEpoch = -1
let renderEpoch = -1
let cached = -1
let phase = 0

export const setPages = () => {
	if (phase !== 0) return
	snapshot = source
	token = context
	compileEpoch = epoch
	phase = 1
}
export const edit = (replaceContext: boolean) => {
	if (source !== 0) return
	source = 1
	if (replaceContext) context = 1
	epoch += 1
	cached = -1
}
export const compileFinished = () => {
	if (phase !== 1 || token !== context || compileEpoch !== epoch) return
	epoch += 1
	cached = -1
	renderEpoch = epoch
	phase = 2
}
export const renderFinished = () => {
	if (phase !== 2 || token !== context || renderEpoch !== epoch) return
	cached = snapshot
	phase = 3
}

export const cacheMatchesSource = () => cached === -1 || cached === source
