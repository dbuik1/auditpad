// Ordering assertions over a rendered surface, a source file or a list.
//
// `a.indexOf(x) < a.indexOf(y)` is true when x is absent: indexOf returns -1
// and -1 is below any real position, so an ordering check written that way
// keeps passing after the string it pins has been renamed away. Every item
// has to be found before its position means anything.
'use strict';

// True when every item appears in the haystack and they appear in the order
// given. Any missing item is a failure, never a pass.
function orderedIn(haystack, ...items) {
	if (typeof haystack !== 'string' && !Array.isArray(haystack)) return false;
	let previous = -1;
	for (const item of items) {
		const at = haystack.indexOf(item);
		if (at === -1 || at <= previous) return false;
		previous = at;
	}
	return true;
}

// The reason an orderedIn check failed, for the assertion's detail line.
function orderingDetail(haystack, ...items) {
	if (typeof haystack !== 'string' && !Array.isArray(haystack)) return 'the haystack is neither text nor a list';
	const missing = items.filter(item => haystack.indexOf(item) === -1);
	if (missing.length) return `not present: ${missing.map(item => JSON.stringify(item)).join(', ')}`;
	return `out of order: ${items.map(item => `${JSON.stringify(item)}@${haystack.indexOf(item)}`).join(' then ')}`;
}

module.exports = { orderedIn, orderingDetail };
