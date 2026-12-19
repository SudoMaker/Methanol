// themes/shared/search.jsx. Two non-reused request identities, two result
// batches each. Completion abstracts any await, including a rejected promise.
let current = 0
let pendingA = false
let pendingB = false
let issuedA = false
let issuedB = false
let owner = 0
let batches = 0
let more = false

export const typeQuery = (id: 1 | 2) => {
	if ((id === 1 && issuedA) || (id === 2 && issuedB)) return
	current = id
	owner = 0
	batches = 0
	more = false
	if (id === 1) {
		issuedA = true
		pendingA = true
	} else {
		issuedB = true
		pendingB = true
	}
}
export const closeOrClear = () => {
	current = 0
	owner = 0
	batches = 0
	more = false
}
export const complete = (id: 1 | 2, failed: boolean) => {
	if (id === 1 ? !pendingA : !pendingB) return
	if (id === 1) pendingA = false
	else pendingB = false
	if (id !== current) return
	owner = id
	if (!failed) {
		batches += 1
		more = batches < 2
	}
}
export const loadMore = () => {
	if (!more) return
	more = false
	if (current === 1) pendingA = true
	else pendingB = true
}

export const noStaleResults = () => (owner === 0 || owner === current) && (current !== 0 || batches === 0)
export const boundedPaging = () => batches <= 2 && (!more || batches === 1)
