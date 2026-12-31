/* The Content Security Policy a passphrase gate page carries, checked as
   written.

   why-test: security – a gate page whose inline script or style does not
   match its listed hash stops working under its own policy, and one
   whose policy allows other origins can send the passphrase elsewhere.

   gatePolicyProblems(html) returns the problems found, or an empty list:
   - the policy is in a meta tag before any script;
   - nothing is allowed by default, and plugins, base addresses and form
     submission are off;
   - scripts and styles run only from the site, plus each inline script and
     style by its current hash, with no 'unsafe-inline' or 'unsafe-eval';
   - the page may fetch only from its own site;
   - no element carries an inline event handler or a style attribute, which
     the policy would refuse. */
'use strict';

const crypto = require('crypto');

const hashOf = text => `'sha256-${crypto.createHash('sha256').update(text, 'utf8').digest('base64')}'`;

function directivesOf(policy) {
	return Object.fromEntries(policy.split(';').map(part => part.trim().split(/\s+/)).filter(part => part[0])
		.map(([name, ...values]) => [name, values]));
}

function gatePolicyProblems(html) {
	const problems = [];
	const live = String(html).replace(/<!--[\s\S]*?-->/g, '');
	const meta = live.match(/<meta\s+http-equiv="Content-Security-Policy"\s+content="([^"]+)"/i);
	if (!meta) return ['no Content-Security-Policy meta tag'];
	const firstScript = live.search(/<script[\s>]/i);
	if (firstScript !== -1 && meta.index > firstScript) problems.push('the policy comes after a script');
	const directives = directivesOf(meta[1]);
	const only = (name, value) => {
		const values = directives[name] || [];
		if (values.length !== 1 || values[0] !== value) problems.push(`${name} is ${values.join(' ') || 'missing'}, not ${value}`);
	};
	only('default-src', "'none'");
	only('object-src', "'none'");
	only('base-uri', "'none'");
	only('form-action', "'none'");
	only('connect-src', "'self'");
	[['script-src', /<script>([\s\S]*?)<\/script>/g], ['style-src', /<style>([\s\S]*?)<\/style>/g]].forEach(([name, pattern]) => {
		const values = directives[name] || [];
		const inline = Array.from(live.matchAll(pattern)).map(match => hashOf(match[1]));
		if (values[0] !== "'self'") problems.push(`${name} does not start with 'self'`);
		if (values.includes("'unsafe-inline'") || values.includes("'unsafe-eval'")) problems.push(`${name} allows unsafe sources`);
		const stale = inline.filter(hash => !values.includes(hash));
		if (stale.length) problems.push(`${name} does not list the current hash ${stale.join(' ')}`);
		if (values.length !== inline.length + 1) problems.push(`${name} lists ${values.length - 1} hash(es) for ${inline.length} inline element(s)`);
	});
	if (/<[a-z][^>]*\son[a-z]+\s*=/i.test(live)) problems.push('an element carries an inline event handler');
	if (/<[a-z][^>]*\sstyle\s*=/i.test(live)) problems.push('an element carries a style attribute');
	return problems;
}

module.exports = { gatePolicyProblems };
