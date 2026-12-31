/* Auditpad: the passphrase rules both encrypting tools apply.

   A passphrase-encrypted file is published beside the Workbench, so anyone
   can copy it and guess passphrases against it offline, as fast as their
   hardware runs PBKDF2, with no lockout. The passphrase is the only
   protection, so a short one is refused before anything is encrypted.

   newPassphrase() draws five groups of five characters with
   crypto.randomInt from a 32-character alphabet that leaves out characters
   read as one another (0 and o, 1 and l), so it can be read aloud or typed
   from paper: 25 characters at 5 bits each, 125 bits.
*/
'use strict';

const crypto = require('crypto');

const MIN_PASSPHRASE_LENGTH = 20;
const NEW_PASSPHRASE_OPTION = '--new-passphrase';
const ALPHABET = 'abcdefghijkmnpqrstuvwxyz23456789';
const GROUPS = 5;
const GROUP_LENGTH = 5;

// Characters as a person counts them, so a passphrase in another script is
// measured by what was typed rather than by UTF-16 code units.
function characterCount(passphrase) {
	return Array.from(String(passphrase)).length;
}

// The refusal for a passphrase the tool will not encrypt with, or null when
// it is long enough. toolPath names the command, so the refusal can say how
// to get a generated one.
function passphraseProblem(passphrase, toolPath) {
	if (!passphrase) {
		return 'An empty passphrase was given. Enter a passphrase and run the command again.';
	}
	if (characterCount(passphrase) < MIN_PASSPHRASE_LENGTH) {
		return `This passphrase is shorter than ${MIN_PASSPHRASE_LENGTH} characters. `
			+ 'The encrypted file is public, so anyone can copy it and guess passphrases against it offline. '
			+ `Use at least ${MIN_PASSPHRASE_LENGTH} characters, or run node ${toolPath} ${NEW_PASSPHRASE_OPTION} for a generated one. Nothing has been encrypted.`;
	}
	return null;
}

function newPassphrase() {
	const groups = [];
	for (let group = 0; group < GROUPS; group += 1) {
		let characters = '';
		for (let index = 0; index < GROUP_LENGTH; index += 1) {
			characters += ALPHABET[crypto.randomInt(ALPHABET.length)];
		}
		groups.push(characters);
	}
	return groups.join('-');
}

module.exports = {
	ALPHABET,
	MIN_PASSPHRASE_LENGTH,
	NEW_PASSPHRASE_OPTION,
	newPassphrase,
	passphraseProblem,
};
