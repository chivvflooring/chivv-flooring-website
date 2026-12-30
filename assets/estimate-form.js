/* CHIVV estimate form: contact-method validation, phone photo handling, confirmed delivery.
   The page still submits as a normal Netlify form if this script cannot run. */
(function(){
  'use strict';
  var MAX_PHOTOS = 5;
  var MAX_ORIGINAL_BYTES = 25 * 1000 * 1000;
  var MAX_PHOTO_BYTES = 1200 * 1000;      // Netlify limits the whole request to 8 MB.
  var MAX_TOTAL_BYTES = 7 * 1000 * 1000;
  var SEND_TIMEOUT_MS = 30000;
  var PHOTO_OPEN_MS = 20000;
  var PENDING_KEY = 'chivv_pending_lead_v1';
  var UNCONFIRMED_KEY = 'chivv_unconfirmed_v1';
  var CALL = 'call or text 678-571-7028';

  // One plain name per service so reports can tell them apart.
  var SERVICE_CATEGORIES = {
    'Hardwood Installation':'hardwood_installation', 'Hardwood Replacement':'hardwood_replacement',
    'Hardwood Refinishing':'hardwood_refinishing', 'Engineered Hardwood':'engineered_flooring',
    'LVP / Laminate':'lvp_laminate', 'Stairs & Trim':'stairs_trim',
    'Floor Preparation & Repairs':'floor_repairs', 'Tile Installation':'tile',
    'Bathroom / Shower Remodeling':'bathroom_shower', 'Not Sure Yet':'not_sure'
  };
  // The page a visitor came from suggests a service. The visitor can change it.
  var PAGE_SERVICES = {
    'hardwood-installation':'Hardwood Installation', 'flooring-replacement':'Hardwood Replacement',
    'refinishing':'Hardwood Refinishing', 'natural-oil-floors':'Hardwood Refinishing',
    'engineered-hardwood':'Engineered Hardwood', 'lvp-laminate':'LVP / Laminate',
    'stairs-trim':'Stairs & Trim', 'floor-preparation':'Floor Preparation & Repairs',
    'bathroom-shower-remodeling':'Bathroom / Shower Remodeling'
  };

  function validEmail(value){ return value.length <= 254 && /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>.]{2,}$/.test(value); }
  function validPhone(value){
    var digits = value.replace(/(?:ext\.?|x)\s*\d+\s*$/i, '').replace(/\D/g, '');
    // Relocating homeowners may only have an international number.
    if(/^\s*\+(?!1)/.test(value)) return digits.length >= 8 && digits.length <= 15;
    return /^1?[2-9]\d{9}$/.test(digits);
  }
  function contactErrors(preference, phone, email){
    var errors = [];
    if(preference === 'Email'){
      if(!validEmail(email)) errors.push(['email', email ? 'Please check the email address. Example: name@example.com' : 'Please enter your email address so we can reply by email.']);
    } else if(preference === 'Phone call' || preference === 'Text message'){
      if(!validPhone(phone)) errors.push(['phone', phone ? 'Please check the phone number. We need all 10 digits.' : 'Please enter your phone number so we can ' + (preference === 'Phone call' ? 'call' : 'text') + ' you.']);
    } else if(!phone && !email){
      errors.push(['phone', 'Please enter a phone number or an email address. One is enough.']);
    }
    // A third value marks an optional detail: the other contact method is the one we will use,
    // so the customer can correct this one or remove it with one tap.
    var flagged = errors.map(function(error){ return error[0]; });
    var any = ['Email','Phone call','Text message'].indexOf(preference) < 0;
    if(phone && !validPhone(phone) && flagged.indexOf('phone') < 0)
      errors.push(any && !validEmail(email) ? ['phone', 'Please check the phone number. We need all 10 digits.'] : ['phone', 'This phone number looks incomplete. Correct it, or remove it and continue.', true]);
    if(email && !validEmail(email) && flagged.indexOf('email') < 0)
      errors.push(any && !validPhone(phone) ? ['email', 'Please check the email address. Example: name@example.com'] : ['email', 'This email address looks incomplete. Correct it, or remove it and continue.', true]);
    return errors;
  }

  function canvasBlob(canvas, quality){ return new Promise(function(resolve){ canvas.toBlob(resolve, 'image/jpeg', quality); }); }
  function isHeic(file){ return /hei[cf]/i.test(file.type) || /\.hei[cf]$/i.test(file.name); }
  // Same approach as the Bento's Group Punch List: shrink on the phone, which also removes location data.
  async function preparePhoto(file){
    var url = URL.createObjectURL(file);
    try {
      var image = new Image();
      image.src = url;
      // A damaged photo must not leave the customer waiting forever.
      await new Promise(function(resolve, reject){
        var timer = setTimeout(function(){ reject(new Error('Took too long')); }, PHOTO_OPEN_MS);
        image.decode().then(function(){ clearTimeout(timer); resolve(); }, function(error){ clearTimeout(timer); reject(error); });
      });
      var canvas = document.createElement('canvas');
      var context = canvas.getContext('2d', {alpha:false});
      var sizes = [1800, 1300, 900];
      for(var s = 0; s < sizes.length; s++){
        var scale = Math.min(1, sizes[s] / Math.max(image.naturalWidth, image.naturalHeight));
        canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
        canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
        context.fillStyle = '#fff';
        context.fillRect(0, 0, canvas.width, canvas.height);
        context.drawImage(image, 0, 0, canvas.width, canvas.height);
        for(var quality = 0.84; quality > 0.4; quality -= 0.18){
          var blob = await canvasBlob(canvas, quality);
          if(blob && blob.size && blob.size <= MAX_PHOTO_BYTES) return {blob:blob, extension:'jpg'};
        }
      }
      throw new Error('Photo could not be made small enough.');
    } catch(error) {
      // Some phones save HEIC photos that the browser cannot open. Send the original so nothing is lost.
      if(isHeic(file) && file.size <= 3 * 1000 * 1000) return {blob:file, extension:'heic'};
      throw error;
    } finally { URL.revokeObjectURL(url); }
  }

  function start(){
    var form = document.querySelector('form[name="estimate-request"]');
    if(!form) return;
    var field = function(name){ return form.querySelector('[name="' + name + '"]'); };
    var value = function(name){ return (field(name).value || '').trim(); };
    var button = form.querySelector('button[type="submit"]');
    var status = document.getElementById('form-status');
    var picker = document.getElementById('project-photos');
    var photoStatus = document.getElementById('photo-status');
    var clearPhotos = document.getElementById('clear-photos');
    var buttonText = button.textContent;
    var photos = [], photoNote = '', selection = 0, preparing = false, sending = false;
    form.noValidate = true;
    field('request-id').value = Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
    // Netlify may have stored a request whose confirmation never reached the customer. A new try,
    // even after reloading, keeps the same request ID and is marked so it is not taken for a new lead.
    var unconfirmed = false;
    try {
      var earlier = JSON.parse(sessionStorage.getItem(UNCONFIRMED_KEY));
      if(earlier && typeof earlier.id === 'string' && Date.now() - earlier.at < 24 * 3600 * 1000){ field('request-id').value = earlier.id.slice(0, 40); unconfirmed = true; }
    } catch(error) { /* Storage may be unavailable. */ }

    // Visitors with an older cached site script arrive without a source page. The
    // previous page on this site is the same information.
    if(/^\/contact(?:\.html)?$/.test(value('page_context'))){
      try {
        var previous = new URL(document.referrer);
        if(previous.origin === window.location.origin) field('page_context').value = previous.pathname.slice(0, 500);
      } catch(error) { /* No previous page on this site. */ }
    }
    var pageKey = (value('page_context').match(/\/services\/([a-z-]+)/) || [])[1];
    if(!field('service').value && PAGE_SERVICES[pageKey]) field('service').value = PAGE_SERVICES[pageKey];

    // iPhones convert HEIC to JPEG by themselves when only standard types are requested.
    var ios = /iP(hone|ad|od)/.test(navigator.userAgent) || (/Mac/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
    if(!ios) picker.accept += ',image/heic,image/heif,.heic,.heif';

    function updateContactLabels(){
      var preference = field('contact-preference').value;
      var phoneNeeded = preference === 'Phone call' || preference === 'Text message';
      var emailNeeded = preference === 'Email';
      document.getElementById('phone-hint').textContent = phoneNeeded ? '(required)' : emailNeeded ? '(optional)' : '';
      document.getElementById('email-hint').textContent = emailNeeded ? '(required)' : phoneNeeded ? '(optional)' : '';
      document.getElementById('contact-help').textContent = phoneNeeded || emailNeeded ? '' : 'Phone or email. One is enough.';
      field('phone').setAttribute('aria-required', String(phoneNeeded));
      field('email').setAttribute('aria-required', String(emailNeeded));
      clearError('phone'); clearError('email');
    }
    function clearError(name){
      var input = field(name), note = document.getElementById('error-' + name);
      input.removeAttribute('aria-invalid');
      if(note){ note.textContent = ''; note.hidden = true; }
      var remove = document.getElementById('remove-' + name);
      if(remove) remove.remove();
    }
    function showError(name, message, optional){
      var input = field(name), note = document.getElementById('error-' + name);
      input.setAttribute('aria-invalid', 'true');
      note.textContent = message; note.hidden = false;
      if(!optional) return;
      var remove = document.createElement('button');
      remove.type = 'button'; remove.id = 'remove-' + name; remove.className = 'form-secondary';
      remove.textContent = name === 'phone' ? 'Remove phone number' : 'Remove email address';
      remove.addEventListener('click', function(event){
        event.preventDefault();
        input.value = ''; clearError(name);
        setStatus((name === 'phone' ? 'Phone number' : 'Email address') + ' removed. You can send your request now.');
        button.focus();
      });
      note.insertAdjacentElement('afterend', remove);
    }
    function setStatus(message, state){ status.textContent = message; status.dataset.state = state || ''; }
    function release(){ sending = false; button.disabled = picker.disabled = clearPhotos.disabled = false; button.textContent = buttonText; }

    field('contact-preference').addEventListener('change', updateContactLabels);
    ['name','phone','email','city','service'].forEach(function(name){
      field(name).addEventListener('input', function(){
        clearError(name);
        if(name === 'phone' || name === 'email'){ clearError('phone'); clearError('email'); }
      });
    });
    updateContactLabels();

    async function readPhotos(){
      var revision = ++selection, files = Array.from(picker.files);
      photos = []; photoNote = ''; preparing = false; photoStatus.textContent = ''; photoStatus.dataset.state = '';
      clearPhotos.hidden = !files.length;
      if(!files.length) return;
      preparing = true;
      var ready = [], total = 0, problems = [];
      for(var i = 0; i < files.length; i++){
        var label = 'Photo ' + (i + 1) + (files[i].name ? ' (' + files[i].name.slice(0, 40) + ')' : '');
        if(i >= MAX_PHOTOS){ problems.push(label + ': only ' + MAX_PHOTOS + ' photos fit'); continue; }
        photoStatus.textContent = 'Getting photo ' + (i + 1) + ' of ' + Math.min(files.length, MAX_PHOTOS) + ' ready…';
        if(files[i].size > MAX_ORIGINAL_BYTES){ problems.push(label + ': file is too large'); continue; }
        try {
          var photo = await preparePhoto(files[i]);
          if(total + photo.blob.size > MAX_TOTAL_BYTES) problems.push(label + ': too large with the others');
          else { total += photo.blob.size; ready.push(photo); }
        } catch(error) { problems.push(label + ': this device could not open it'); }
        if(revision !== selection) return;
      }
      photos = ready; preparing = false; photoNote = problems.join('; ');
      photoStatus.dataset.state = problems.length ? 'error' : '';
      photoStatus.textContent = ready.length + (ready.length === 1 ? ' photo is ready.' : ' photos are ready.') +
        (problems.length ? ' Not attached: ' + photoNote + '. You can still send your request and text us those photos at 678-571-7028.' : '');
    }
    var photoWork = Promise.resolve();
    // If the customer changes the photos while we wait, wait for the new choice too.
    async function photosReady(){ var work; do { work = photoWork; await work; } while(work !== photoWork); }
    function offerWithoutPhotos(){
      if(!photos.length || document.getElementById('send-without-photos')) return;
      var retry = document.createElement('button');
      retry.type = 'button'; retry.id = 'send-without-photos'; retry.className = 'form-secondary';
      retry.textContent = 'Send without photos';
      retry.addEventListener('click', function(){
        var count = photos.length;
        picker.value = ''; photoWork = readPhotos();
        photoNote = count + ' left out because sending with photos did not work';
        retry.remove(); form.requestSubmit();
      });
      status.insertAdjacentElement('afterend', retry);
    }
    picker.addEventListener('change', function(){ photoWork = readPhotos(); });
    clearPhotos.addEventListener('click', function(){ picker.value = ''; photoWork = readPhotos(); picker.focus(); });

    function problems(){
      var errors = [];
      if(value('name').length < 2) errors.push(['name', 'Please enter your name.']);
      errors = errors.concat(contactErrors(field('contact-preference').value, value('phone'), value('email')));
      if(value('city').length < 2) errors.push(['city', 'Please enter the city or ZIP code of the project.']);
      if(!field('service').value) errors.push(['service', 'Please choose a service, or "Not Sure Yet".']);
      return errors;
    }

    // Runs before the tracking script, so a rejected form is never counted as an attempt.
    document.addEventListener('submit', function(event){
      if(event.target !== form) return;
      if(sending){ event.preventDefault(); event.stopImmediatePropagation(); return; }
      ['name','phone','email','city','service'].forEach(clearError);
      var errors = problems();
      if(!errors.length) return;
      event.preventDefault(); event.stopImmediatePropagation();
      errors.forEach(function(error){ showError(error[0], error[1], error[2]); });
      setStatus('Please check the highlighted ' + (errors.length === 1 ? 'field' : 'fields') + '. Nothing you typed was lost.', 'error');
      var first = field(errors[0][0]);
      first.focus();
      if(first.scrollIntoView) first.scrollIntoView({block:'center'});
    }, true);

    // Runs after the tracking script has recorded the attempt.
    document.addEventListener('submit', async function(event){
      if(event.target !== form || event.defaultPrevented) return;
      event.preventDefault();
      sending = true; button.disabled = picker.disabled = clearPhotos.disabled = true;
      var skip = document.getElementById('send-without-photos');
      if(skip) skip.remove();
      button.textContent = 'SENDING…';
      setStatus(preparing ? 'Getting your photos ready, then sending…' : 'Sending your request…', 'busy');
      await photosReady();

      var service = field('service').value;
      var data = new FormData(form);
      ['project-photos','project-photo-2','project-photo-3','project-photo-4','project-photo-5'].forEach(function(name, index){
        data.delete(name);
        if(photos[index]) data.append(name, photos[index].blob, 'project-photo-' + (index + 1) + '.' + photos[index].extension);
      });
      if(!data.has('form-name')) data.set('form-name', 'estimate-request');
      data.set('photo-note', photoNote.slice(0, 600));
      data.set('delivery-note', unconfirmed ? 'Possible repeat: an earlier try with this same request-id was not confirmed. Check for the same request-id.' : '');
      data.set('subject', (unconfirmed ? '(possible repeat) ' : '') + 'CHIVV estimate request: ' + service + ', ' + value('city').slice(0, 60));

      var controller = new AbortController();
      // Photos need longer on a slow connection: allow for about 40 KB a second.
      var photoBytes = photos.reduce(function(sum, photo){ return sum + photo.blob.size; }, 0);
      if(photos.length) setStatus('Sending your request and photos. This can take a minute or two on a slow connection…', 'busy');
      var timer = setTimeout(function(){ controller.abort(); }, SEND_TIMEOUT_MS + photoBytes / 40);
      try {
        var response = await fetch(form.getAttribute('action'), {method:'POST', body:data, signal:controller.signal});
        var page = await response.text();
        if(!response.ok || page.indexOf('data-page="lead-confirmation"') < 0) throw new Error('Not confirmed');
        unconfirmed = false;
        try { sessionStorage.removeItem(UNCONFIRMED_KEY); } catch(ignored) {}
        try {
          var pending = JSON.parse(sessionStorage.getItem(PENDING_KEY));
          if(pending) sessionStorage.setItem(PENDING_KEY, JSON.stringify(Object.assign(pending, {submitted_at:Date.now(), page_context:value('page_context'), service_category:SERVICE_CATEGORIES[service] || 'other'})));
        } catch(error) { /* Reporting must never block a customer. */ }
        window.dispatchEvent(new CustomEvent('chivv:accepted', {detail:{url:form.getAttribute('action')}}));
      } catch(error) {
        unconfirmed = true;
        try { sessionStorage.removeItem(PENDING_KEY); sessionStorage.setItem(UNCONFIRMED_KEY, JSON.stringify({id:value('request-id'), at:Date.now()})); } catch(ignored) {}
        window.dataLayer = window.dataLayer || [];
        window.dataLayer.push({event:'estimate_form_error', error_type:error.name === 'AbortError' ? 'timeout' : 'delivery'});
        setStatus('We could not confirm your request. Everything you entered is still here. Please try again, or ' + CALL + '. If the first try did reach us, we will see that both are the same request.', 'error');
        release();
        offerWithoutPhotos();
      } finally { clearTimeout(timer); }
    });

    window.addEventListener('chivv:accepted', function(event){
      form.reset(); photos = [];
      window.location.assign(event.detail.url);
    });
    // Coming back with the Back button must not leave a dead button behind.
    window.addEventListener('pageshow', function(event){ if(event.persisted){ release(); setStatus(''); } });
  }

  if(typeof window !== 'undefined') window.CHIVVEstimate = {contactErrors:contactErrors, validPhone:validPhone, validEmail:validEmail};
  if(document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
