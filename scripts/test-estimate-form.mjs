import fs from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';

const code = fs.readFileSync(new URL('../assets/estimate-form.js', import.meta.url), 'utf8');
const html = fs.readFileSync(new URL('../contact.html', import.meta.url), 'utf8');
const window = {};
vm.runInNewContext(code, {window, document:{readyState:'complete', querySelector:() => null}});
const fields = (preference, phone, email) => Array.from(window.CHIVVEstimate.contactErrors(preference, phone, email), error => error[0]).join(',');

// preference, phone, email, fields that must be corrected
for(const [preference, phone, email, expected] of [
  ['Email', '', 'homeowner@example.com', ''],
  ['Email', '6785550100', '', 'email'],
  ['Email', '', 'not-an-email', 'email'],
  ['Phone call', '(678) 555-0100', '', ''],
  ['Phone call', '', 'homeowner@example.com', 'phone'],
  ['Text message', '+1 678 555 0100', '', ''],
  ['Text message', '555-0100', '', 'phone'],
  ['', '6785550100', '', ''],
  ['', '', 'homeowner@example.com', ''],
  ['', '6785550100', 'homeowner@example.com', ''],
  ['', '', '', 'phone'],
  ['', '12', 'homeowner@example.com', 'phone'],
  ['', '678-555-0100 ext. 12', '', ''],
  ['', '+44 20 7946 0958', '', '']
]) assert.equal(fields(preference, phone, email), expected, JSON.stringify([preference, phone, email]));

// Netlify only stores fields that exist in the published HTML, one file per field.
for(const name of ['project-photos','project-photo-2','project-photo-3','project-photo-4','project-photo-5','request-id','subject','contact-preference','discovery-source'])
  assert.ok(html.includes('name="' + name + '"'), name + ' must be in the published form');
// A mistake in the contact detail we will not use can be removed; the chosen one cannot.
const removable = (preference, phone, email) => Array.from(window.CHIVVEstimate.contactErrors(preference, phone, email)).filter(error => error[2]).map(error => error[0]).join(',');
assert.equal(removable('Email', '12', 'homeowner@example.com'), 'phone');
assert.equal(removable('Text message', '6785550100', 'bad'), 'email');
assert.equal(removable('', '6785550100', 'bad'), 'email');
assert.equal(removable('Phone call', '12', 'homeowner@example.com'), '');
assert.match(html, /name="delivery-note"/, 'Netlify only stores fields present in the page');
assert.match(html, /name="photo-note"/);
assert.doesNotMatch(html, /name="(?:phone|email)"[^>]*\srequired/, 'Phone and email must not both be forced by the browser');
console.log('Estimate form checks passed.');
