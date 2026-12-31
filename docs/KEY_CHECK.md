# What the key check looks for

In the Workbench, Report setup, Word templates, setup files, question packs and
signed packs all go through one check, `workbench-key-check.js`, when they are
opened and when they are saved. A team’s AI settings go through it before they
are added to a pack or downloaded as files for an IT team. This is its test:

> A key in a listed format, in a file a person would really have, must not
> reach a draft, a saved file, a pack or a report.

A file a person would really have includes every part of a Word file, tables, a
key split by formatting or a line wrap, file names, drafts reopened from an
older version, setup files, question packs and packs before signing.

- **A listed format is refused.** The refusal says where the key is: the line,
  the field, the part of the Word file or the file’s name. In shared settings,
  it also names the kind of key. The check hides a field name or Word heading
  that contains part of the listed key.
- **Anything the general rule finds is a guess, and is never refused.** Auditpad
  asks once, says where it is without showing it, and lets the person stop or
  carry on. It remembers the answer in that audit by a short sum of the value,
  so the same value is not asked about twice.
  The Team AI form is the exception. The Workbench and the Scanner refuse AI
  settings that hold a bearer token, a value starting `sk-`, `pk-` or `rk-`, or
  an unbroken run of 48 or more letters, digits and `_+=-`, so the form refuses
  those too and says which row they are on.
- **A file that can’t be checked is refused.** That covers a damaged file inside
  a Word file and files more than four deep inside one another.

## Listed formats

### From gitleaks

These come from the default rules of
[gitleaks 8.28.0](https://github.com/gitleaks/gitleaks/tree/v8.28.0), released
under the MIT License.

- 1Password secret key
- 1Password service account token
- Adobe client secret
- age secret key
- Alibaba access key
- Artifactory API key
- Artifactory reference token
- Authress access key
- AWS access key
- Azure client secret
- ClickHouse Cloud key
- Clojars token
- Cloudflare origin key
- Databricks token
- DigitalOcean token
- Doppler token
- Duffel token
- Dynatrace token
- EasyPost token
- Facebook page token
- Flutterwave key
- Fly.io token
- Frame.io token
- Google API key
- GitHub token
- GitHub fine-grained token
- GitLab job token
- GitLab token
- GitLab runner registration token
- GitLab session cookie
- Grafana token
- Harness key
- Terraform Cloud token
- Heroku key
- Hugging Face token
- Infracost token
- 42 client secret
- JSON Web Token
- Linear key
- MaxMind licence key
- Microsoft Teams webhook
- Notion token
- npm token
- Octopus Deploy key
- OpenAI or Anthropic key
- OpenShift token
- Perplexity key
- PlanetScale token
- Postman key
- Prefect token
- Pulumi token
- PyPI token
- ReadMe token
- RubyGems token
- Scalingo token
- SendGrid key
- Sendinblue key
- Sentry token
- SettleMint token
- Shippo token
- Shopify token
- Slack token
- Slack webhook
- Sourcegraph token
- Square token
- Stripe key
- Twilio key
- Vault token

### Added by Auditpad

- Google OAuth client secret
- Google OAuth access token
- Groq key
- xAI key
- Replicate token
- Stripe webhook secret
- Restricted or publishable key with a hyphen
- Private part of a JSON Web Key
- PuTTY private key file
- PEM or PGP private key

### Private keys with no header

These are recognised by their first bytes in base64. Ed25519 and X25519 keys
are recognised in hexadecimal too.

- Ed25519 or X25519 private key
- Elliptic curve private key
- Elliptic curve private key, older form
- RSA private key
- RSA private key, older form
- OpenSSH private key

## The general rule

A name followed by a long value that looks random is asked about, whatever its
format.

- **Names:** API key, access key, private key, secret key, signing key, client
  secret, token, secret, password, pwd, passcode, passphrase and credential,
  joined up in any of the usual ways, such as `CLIENT_SECRET` or `apiKey`. The
  word “key” by itself counts too, with a stricter reading of the value. A
  public key, a site key and the token a page puts in its own form do not count.
- **What may stand between them:** a space, punctuation, “is”, a table cell, a
  line break or markup, or up to 30 characters of other words and then one of
  those. After other words the value is read as strictly as after “key”. A name
  at the top of a table’s column covers the cells below it. A form field ends
  what its label covers, and a hidden field is not read.
- **Long:** 16 characters or more, wrapped over lines or not.
- **Looks random:** it does not read as words, numbers, dates, an address, a
  path or a selector. An id, a hash or a commit is let through, unless an API
  key, a secret or the like is set to it with a colon or an equals sign.

`Authorization` headers with a bearer token or a basic sign-in are asked about
in the same way, and so is a password inside a web address. So is a field in a
JSON file that is named for a credential, unless it holds plain words, a
selector or an id.

## Known limits

A question about an unlisted key can show its first few characters when they
also appear in a Word heading or a JSON field name.

The check does not see:

- a listed key with a non-breaking space inside it
- a listed key that several tabs cut into short pieces
- a key split across two table cells
- a key straight after the data of a picture, a font, a video or a sound
  recording held in the text
- a key of an unlisted format with no name beside it
- a long random value of an unlisted format split over two lines of a list of
  models
- a key or password shorter than 16 characters in an unlisted format, unless a
  JSON field is named for a key or password; one named for a token still
  needs 16
- a key made only of hexadecimal characters after “token”, “password” or “key”
  by itself, or in a table’s column, since it reads as a hash
- a key made only of lower case or only of capital letters, shorter than 28
  characters
- a password made of ordinary words, or one with a quotation mark, a comma, a
  semicolon, a bar or an angle bracket within its first 16 characters
- a password that starts with a full stop, a slash or a hash sign
- a random value that happens to read as words, about one in 150 at 16
  characters and one in two thousand at 24
- a listed key joined straight on to a letter or a digit before it
- a key with codes inside codes, such as an address encoded twice
- a key in a picture, a video or a sound recording
- a key someone has hidden on purpose, for example reversed, encrypted or
  split into short groups or over separate properties
- a key typed into Auditpad by hand, until it is saved in a setup file, a pack or
  the files for an IT team
- a key in a saved audit, or in a file opened in the Scanner, which do not go
  through this check

So no screen says that every key is caught.
