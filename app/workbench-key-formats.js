/* Auditpad Workbench – the key formats WorkbenchKeyCheck looks for. Each entry is
   [name, pattern]. docs/KEY_CHECK.md lists the same names.

   MARKED comes from the default rules of gitleaks 8.28.0
   (https://github.com/gitleaks/gitleaks), rewritten for JavaScript. Rules that
   need a service's name beside the value are left to the general rule in
   workbench-key-check.js, and a few patterns are looser than the original.
   MARKED_BY_FETTLE and BYTES are Auditpad's own.

   The gitleaks licence:

   MIT License

   Copyright (c) 2019 Zachary Rice

   Permission is hereby granted, free of charge, to any person obtaining a copy
   of this software and associated documentation files (the "Software"), to deal
   in the Software without restriction, including without limitation the rights
   to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
   copies of the Software, and to permit persons to whom the Software is
   furnished to do so, subject to the following conditions:

   The above copyright notice and this permission notice shall be included in all
   copies or substantial portions of the Software.

   THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
   IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
   FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
   AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
   LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
   OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
   SOFTWARE.

   UMD: browser global `WorkbenchKeyFormats`, module in Node. */
(function (root, factory) {
	if (typeof module === 'object' && module.exports) module.exports = factory();
	else root.WorkbenchKeyFormats = factory();
}(typeof globalThis !== 'undefined' ? globalThis : this, function () {
	'use strict';

	const MARKED = Object.freeze([
		['1Password secret key', 'A3-[A-Z0-9]{6}-(?:[A-Z0-9]{11}|[A-Z0-9]{6}-[A-Z0-9]{5})-[A-Z0-9]{5}-[A-Z0-9]{5}-[A-Z0-9]{5}'],
		['1Password service account token', 'ops_eyJ[A-Za-z0-9+/]{250,}'],
		['Adobe client secret', 'p8e-[A-Za-z0-9]{32}'],
		['age secret key', 'AGE-SECRET-KEY-1[QPZRY9X8GF2TVDW0S3JN54KHCE6MUA7L]{58}'],
		['Alibaba access key', 'LTAI[A-Za-z0-9]{20}'],
		['Artifactory API key', 'AKCp[A-Za-z0-9]{69}'],
		['Artifactory reference token', 'cmVmd[A-Za-z0-9]{59}'],
		['Authress access key', '(?:sc|ext|scauth|authress)_[A-Za-z0-9]{5,30}\\.[A-Za-z0-9]{4,6}\\.acc[_-][A-Za-z0-9-]{10,32}\\.[A-Za-z0-9+/_=-]{30,120}'],
		['AWS access key', '(?:A3T[A-Z0-9]|AKIA|ASIA|ABIA|ACCA)[A-Z0-9]{16}(?![A-Za-z0-9])'],
		['Azure client secret', '[A-Za-z0-9_~.]{3}\\dQ~[A-Za-z0-9_~.-]{31,34}'],
		['ClickHouse Cloud key', '4b1d[A-Za-z0-9]{38}(?![A-Za-z0-9])'],
		['Clojars token', 'CLOJARS_[A-Za-z0-9]{60}'],
		['Cloudflare origin key', 'v1\\.0-[a-f0-9]{24}-[a-f0-9]{146}'],
		['Databricks token', 'dapi[a-f0-9]{32}'],
		['DigitalOcean token', 'do[opr]_v1_[a-f0-9]{64}'],
		['Doppler token', 'dp\\.pt\\.[A-Za-z0-9]{43}'],
		['Duffel token', 'duffel_(?:test|live)_[A-Za-z0-9_=-]{43}'],
		['Dynatrace token', 'dt0c01\\.[A-Za-z0-9]{24}\\.[A-Za-z0-9]{64}'],
		['EasyPost token', 'EZ[AT]K[A-Za-z0-9]{54}'],
		['Facebook page token', 'EAA[MC][A-Za-z0-9]{100,}'],
		['Flutterwave key', 'FLW(?:SEC|PUB)K_TEST-[A-Ha-h0-9]{12}'],
		['Fly.io token', '(?:fo1_[A-Za-z0-9_-]{43}|fm1[ar]_[A-Za-z0-9+/]{100,}|fm2_[A-Za-z0-9+/]{100,})'],
		['Frame.io token', 'fio-u-[A-Za-z0-9_=-]{64}'],
		['Google API key', 'AIza[A-Za-z0-9_-]{35}'],
		['GitHub token', 'gh[pousr]_[A-Za-z0-9]{30,}'],
		['GitHub fine-grained token', 'github_(?:pat)_[A-Za-z0-9_]{30,}'],
		['GitLab job token', 'glcbt-[A-Za-z0-9]{1,5}_[A-Za-z0-9_-]{20}'],
		['GitLab token', 'gl(?:pat|dt|rt|ptt|ffct|ft|imt|agent|oas|soat)-[A-Za-z0-9_-]{20}'],
		['GitLab runner registration token', 'GR1348941[A-Za-z0-9_-]{20}'],
		['GitLab session cookie', '_gitlab_session=[a-z0-9]{32}'],
		['Grafana token', '(?:glc_[A-Za-z0-9+/]{32,}|glsa_[A-Za-z0-9]{32}_[A-Fa-f0-9]{8}|eyJrIjoi[A-Za-z0-9]{70,})'],
		['Harness key', '(?:pat|sat)\\.[A-Za-z0-9_-]{22}\\.[A-Za-z0-9]{24}\\.[A-Za-z0-9]{20}'],
		['Terraform Cloud token', '[A-Za-z0-9]{14}\\.atlasv1\\.[A-Za-z0-9_=-]{60,70}'],
		['Heroku key', 'HRKU-AA[A-Za-z0-9_-]{58}'],
		['Hugging Face token', '(?:hf|api_org)_[A-Za-z0-9]{30,}'],
		['Infracost token', 'ico-[A-Za-z0-9]{32}'],
		['42 client secret', 's-s4t2(?:ud|af)-[a-f0-9]{64}'],
		['JSON Web Token', 'ey[A-Za-z0-9_-]{10,}\\.ey[A-Za-z0-9/\\\\_-]{10,}\\.[A-Za-z0-9/\\\\_-]{10,}'],
		['Linear key', 'lin_api_[A-Za-z0-9]{40}'],
		['MaxMind licence key', '[A-Za-z0-9]{6}_[A-Za-z0-9]{29}_mmk'],
		['Microsoft Teams webhook', 'https://[a-z0-9]+\\.webhook\\.office\\.com/webhookb2/[a-z0-9-]{36}@[a-z0-9-]{36}/IncomingWebhook/[a-z0-9]{32}', 'i'],
		['Notion token', 'ntn_[0-9]{11}[A-Za-z0-9]{35}'],
		['npm token', 'npm_[A-Za-z0-9]{30,}'],
		['Octopus Deploy key', 'API-[A-Z0-9]{26}'],
		['OpenAI or Anthropic key', 'sk-(?:(?:proj|svcacct|admin|ant-api\\d\\d)-[A-Za-z0-9_-]{16,}|(?=[A-Za-z0-9_-]*\\d)(?=[A-Za-z0-9_-]*[A-Z]|[A-Za-z0-9_-]*[a-z0-9]{20}|[A-Za-z0-9_-]*[0-9a-f]{8}-[0-9a-f]{4}-)(?!SK-)[A-Za-z0-9_-]{16,})'],
		['OpenShift token', 'sha256~[A-Za-z0-9_-]{43}'],
		['Perplexity key', 'pplx-[A-Za-z0-9]{48}'],
		['PlanetScale token', 'pscale_(?:tkn|oauth|pw)_[A-Za-z0-9_=.-]{32,64}'],
		['Postman key', 'PMAK-[A-Fa-f0-9]{24}-[A-Fa-f0-9]{34}'],
		['Prefect token', 'pnu_[A-Za-z0-9]{36}'],
		['Pulumi token', 'pul-[a-f0-9]{40}'],
		['PyPI token', 'pypi-AgEIcHlwaS5vcmc[A-Za-z0-9_-]{50,}'],
		['ReadMe token', 'rdme_[a-z0-9]{70}'],
		['RubyGems token', 'rubygems_[a-f0-9]{48}'],
		['Scalingo token', 'tk-us-[A-Za-z0-9_-]{48}'],
		['SendGrid key', 'SG\\.[A-Za-z0-9=_-]{16,}\\.[A-Za-z0-9=_-]{16,}'],
		['Sendinblue key', 'xkeysib-[a-f0-9]{64}-[A-Za-z0-9]{16}'],
		['Sentry token', '(?:sntrys_eyJpYXQiO[A-Za-z0-9+/]{10,}|sntryu_[a-f0-9]{64})'],
		['SettleMint token', 'sm_[aps]at_[A-Za-z0-9]{16}'],
		['Shippo token', 'shippo_(?:live|test)_[A-Fa-f0-9]{40}'],
		['Shopify token', 'shp(?:at|ca|pa|ss)_[A-Fa-f0-9]{32}'],
		['Slack token', '(?:xox[abeoprs]-[A-Za-z0-9-]{10,}|xoxe\\.xox[bp]-\\d-[A-Za-z0-9]{40,}|xapp-\\d-[A-Za-z0-9]+-\\d+-[A-Za-z0-9]+)'],
		['Slack webhook', 'hooks\\.slack\\.com/(?:services|workflows|triggers)/[A-Za-z0-9+/]{43,56}'],
		['Sourcegraph token', 'sgp_(?:(?:[A-Fa-f0-9]{16}|local)_)?[A-Fa-f0-9]{40}'],
		['Square token', '(?:EAAA(?=[A-Za-z0-9_-]*[G-Zg-z])|sq0atp-)[A-Za-z0-9_-]{22,60}'],
		['Stripe key', '(?:sk|rk)_(?:test|live|prod)_[A-Za-z0-9]{10,99}'],
		['Twilio key', 'SK[0-9a-fA-F]{32}(?![A-Za-z0-9])'],
		['Vault token', 'hv[bs]\\.[A-Za-z0-9_-]{90,}'],
	]);
	const PRIVATE_JWK = 'Private part of a JSON Web Key';
	const MARKED_BY_FETTLE = Object.freeze([
		['Google OAuth client secret', 'GOCSPX-[A-Za-z0-9_-]{28}'],
		['Google OAuth access token', 'ya29\\.[A-Za-z0-9_.-]{40,}'],
		['Groq key', 'gsk_[A-Za-z0-9]{30,}'],
		['xAI key', 'xai-[A-Za-z0-9]{30,}'],
		['Replicate token', 'r8_[A-Za-z0-9]{37}'],
		['Stripe webhook secret', 'whsec_[A-Za-z0-9+/_-]{20,}'],
		['Restricted or publishable key with a hyphen', '[pr]k-(?=[A-Za-z0-9_-]*\\d)[A-Za-z0-9_-]{16,}'],
		[PRIVATE_JWK, '["\'“”‘’]{1,2}d["\'“”‘’]{1,2}\\s*:\\s*["\'“”‘’]{1,2}[A-Za-z0-9_-]{40,}'],
		['PuTTY private key file', 'PuTTY-User-Key-File-\\d'],
		['PEM or PGP private key', '-----\\s*(?:BEGIN[A-Z0-9\\s_-]*PRIVATE\\s*KEY|begin[a-z0-9\\s_-]*private\\s*key)'],
	]);
	// The first bytes of a private key in base64, read with all white space gone.
	const BYTES = Object.freeze([
		['Ed25519 or X25519 private key', 'MC4CAQAwBQYDK2V[uw]BCIEI'],
		['Elliptic curve private key', 'MI[A-Za-z0-9+/]{2}AgEAM[A-Za-z0-9+/]{2}GByqGSM49'],
		['Elliptic curve private key, older form', '(?:MH[Qc]CAQEEI|MIGkAgEBBD|MIHcAgEBBEI)[A-Za-z0-9+/]{40}'],
		['RSA private key', 'MII[A-Za-z0-9+/]{3}IBADANBgkqhkiG9w0BAQEFAASC'],
		['RSA private key, older form', 'MII[A-Za-z0-9+/]{3}IBAAK[BC][A-Za-z0-9+/]{40}'],
		['OpenSSH private key', 'b3BlbnNzaC1[r]ZXktdjE'],
	]);

	return Object.freeze({ MARKED, MARKED_BY_FETTLE, BYTES, PRIVATE_JWK });
}));
