
document.addEventListener('DOMContentLoaded', function(){
  // Accessible mobile navigation
  const navToggle = document.querySelector('.nav-toggle');
  const navigation = document.querySelector('.navlinks');
  if(navToggle && navigation){
    function closeNavigation(){
      navigation.classList.remove('open');
      navToggle.setAttribute('aria-expanded','false');
      navToggle.setAttribute('aria-label','Open navigation');
    }
    navToggle.addEventListener('click', function(){
      const willOpen = !navigation.classList.contains('open');
      navigation.classList.toggle('open', willOpen);
      navToggle.setAttribute('aria-expanded', String(willOpen));
      navToggle.setAttribute('aria-label', willOpen ? 'Close navigation' : 'Open navigation');
    });
    navigation.querySelectorAll('a').forEach(function(link){
      link.addEventListener('click', closeNavigation);
    });
    document.addEventListener('keydown', function(event){
      if(event.key === 'Escape') closeNavigation();
    });
  }

  // Only one process card open at a time
  document.querySelectorAll('.process').forEach(function(group){
    const cards = group.querySelectorAll('.step');
    cards.forEach(function(card){
      card.setAttribute('tabindex','0');
      card.setAttribute('role','button');
      card.setAttribute('aria-expanded','false');
      function toggle(){
        const willOpen = !card.classList.contains('open');
        cards.forEach(function(c){c.classList.remove('open'); c.setAttribute('aria-expanded','false');});
        if(willOpen){card.classList.add('open'); card.setAttribute('aria-expanded','true');}
      }
      card.addEventListener('click', toggle);
      card.addEventListener('keydown', function(e){
        if(e.key==='Enter'||e.key===' '){e.preventDefault();toggle();}
      });
    });
  });

  // FAQ accordion
  document.querySelectorAll('.faq-item').forEach(function(item){
    const q=item.querySelector('.faq-q');
    if(!q) return;
    q.setAttribute('tabindex','0');
    q.setAttribute('role','button');
    q.setAttribute('aria-expanded','false');
    function toggle(){
      const isOpen = item.classList.toggle('open');
      q.setAttribute('aria-expanded', String(isOpen));
    }
    q.addEventListener('click',toggle);
    q.addEventListener('keydown',function(e){if(e.key==='Enter'||e.key===' '){e.preventDefault();toggle();}});
  });

  // Preserve the first landing source within this browser tab for up to 30 minutes.
  // Store only campaign fields and paths, never form contents or arbitrary query strings.
  const sourceKeys = ['utm_source','utm_medium','utm_campaign','utm_term','utm_content','gclid'];
  const sourceStorageKey = 'chivv_lead_source_v1';
  const estimateContextKey = 'chivv_estimate_context_v1';
  const pendingLeadKey = 'chivv_pending_lead_v1';
  const countedLeadKey = 'chivv_lead_counted_v1';
  const params = new URLSearchParams(window.location.search);
  const now = Date.now();
  let source = null;
  try {
    const saved = JSON.parse(window.sessionStorage.getItem(sourceStorageKey));
    if(saved && typeof saved === 'object' && typeof saved.captured_at === 'number' &&
       now >= saved.captured_at && now - saved.captured_at < 30 * 60 * 1000) source = saved;
  } catch(error) { /* Lead submission must work when browser storage is unavailable. */ }
  const taggedArrival = sourceKeys.some(function(key){ return Boolean(params.get(key)); });
  if(!source || taggedArrival){
    source = {captured_at:now, landing_page:window.location.origin + window.location.pathname};
    sourceKeys.forEach(function(key){ source[key] = (params.get(key) || '').slice(0,200); });
    try {
      const referrer = new URL(document.referrer);
      source.referrer_host = referrer.origin === window.location.origin ? '' : referrer.hostname;
    } catch(error) { source.referrer_host = ''; }
    try { window.sessionStorage.setItem(sourceStorageKey, JSON.stringify(source)); } catch(error) {}
  }
  const pageContext = window.location.pathname || '/';
  let estimateContext = '';
  try {
    const savedContext = JSON.parse(window.sessionStorage.getItem(estimateContextKey));
    if(savedContext && typeof savedContext === 'object' && typeof savedContext.captured_at === 'number' &&
       now >= savedContext.captured_at && now - savedContext.captured_at < 30 * 60 * 1000 &&
       typeof savedContext.page_context === 'string') estimateContext = savedContext.page_context;
  } catch(error) { /* Context falls back to the current page when storage is unavailable. */ }
  const estimateForm = document.querySelector('form[name="estimate-request"]');
  if(estimateForm){
    sourceKeys.concat(['landing_page','referrer_host']).forEach(function(key){
      const field = estimateForm.querySelector('[name="' + key + '"]');
      if(field) field.value = typeof source[key] === 'string' ? source[key].slice(0,500) : '';
    });
    const contextField = estimateForm.querySelector('[name="page_context"]');
    // Attribute the request to the page where the visitor chose Estimate, not merely the form URL.
    if(contextField) contextField.value = (estimateContext || pageContext).slice(0,500);
    const requestedService = (params.get('service') || '').slice(0,100);
    const serviceField = estimateForm.querySelector('[name="service"]');
    if(requestedService && serviceField){
      Array.from(serviceField.options).some(function(option){
        if(option.value.toLowerCase() === requestedService.toLowerCase()){
          serviceField.value = option.value;
          return true;
        }
        return false;
      });
    }
    // A request that Netlify accepts is not automatically a new customer. Tests, spam and sales
    // pitches are recognised here; Netlify's own spam filter result is not visible to this page.
    const typed = function(name){ const field = estimateForm.querySelector('[name="' + name + '"]'); return ((field && field.value) || '').trim(); };
    const pitch = /<a\b|\bseo\b|\bback ?links?\b|\bguest post|\blink building\b|search engine optimi[sz]ation|\brank(?:ing)? (?:your|higher|on google)\b|\bdigital marketing\b|\blead generation\b|\b(?:qualified|exclusive) leads\b|\bmore (?:leads|customers|clients) (?:for|to) your\b|\bgrow your (?:business|company)\b|\bsocial media (?:marketing|management)\b|\bvirtual assistants?\b|\bbusiness (?:loans?|funding)\b|\bmerchant cash\b|\bwhite[ -]label\b|\b(?:takeoff|estimating) services?\b/i;
    const leadStatus = function(){
      if(/^SYSTEM TEST/i.test(typed('name'))) return 'test';
      if(typed('bot-field')) return 'spam';
      if(/https?:|www\.|<a\b/i.test(typed('name') + ' ' + typed('city')) || pitch.test(typed('project'))) return 'review';
      if(typed('discovery-source') === 'I am a past customer') return 'returning';
      try { if(now - Number(window.localStorage.getItem(countedLeadKey)) < 30 * 24 * 3600 * 1000) return 'repeat'; } catch(error) {}
      return 'new';
    };
    estimateForm.addEventListener('submit', function(){
      // An attempt is not a delivered lead. Confirm delivery in Netlify before reporting conversions.
      const attribution = {
        submitted_at:Date.now(),
        lead_status:leadStatus(),
        landing_page:typeof source.landing_page === 'string' ? source.landing_page.slice(0,500) : '',
        page_context:(estimateContext || pageContext).slice(0,500),
        referrer_host:typeof source.referrer_host === 'string' ? source.referrer_host.slice(0,200) : '',
        utm_source:typeof source.utm_source === 'string' ? source.utm_source.slice(0,200) : '',
        utm_medium:typeof source.utm_medium === 'string' ? source.utm_medium.slice(0,200) : '',
        utm_campaign:typeof source.utm_campaign === 'string' ? source.utm_campaign.slice(0,200) : ''
      };
      try { window.sessionStorage.setItem(pendingLeadKey, JSON.stringify(attribution)); } catch(error) {}
      window.dataLayer = window.dataLayer || [];
      window.dataLayer.push(Object.assign({event:'estimate_form_attempt', form_name:'estimate-request'}, attribution));
    });
  }

  // Every accepted request is estimate_form_accepted. Only a first one that is not a test, spam,
  // a sales pitch or a past customer is also generate_lead. The owner decides what is qualified.
  // Count a lead only after Netlify redirects a submitted form to this confirmation page.
  // The short-lived marker prevents refreshes and direct visits from creating conversions.
  if(document.body && document.body.dataset.page === 'lead-confirmation'){
    let pendingLead = null;
    try {
      pendingLead = JSON.parse(window.sessionStorage.getItem(pendingLeadKey));
      window.sessionStorage.removeItem(pendingLeadKey);
    } catch(error) { /* Confirmation content still works when browser storage is unavailable. */ }
    const submittedAt = pendingLead && Number(pendingLead.submitted_at);
    if(Number.isFinite(submittedAt) && submittedAt > 0 && now >= submittedAt && now - submittedAt < 30 * 60 * 1000){
      window.dataLayer = window.dataLayer || [];
      if(pendingLead.lead_status !== 'test' && pendingLead.lead_status !== 'spam') window.dataLayer.push(Object.assign({event:'estimate_form_accepted', form_name:'estimate-request'}, pendingLead));
      if(pendingLead.lead_status === 'new'){
        window.dataLayer.push(Object.assign({event:'generate_lead', form_name:'estimate-request'}, pendingLead));
        try { window.localStorage.setItem(countedLeadKey, String(now)); } catch(error) {}
      }
    }
  }

  document.querySelectorAll('a[href^="tel:"]').forEach(function(link){
    link.addEventListener('click', function(){
      window.dataLayer = window.dataLayer || [];
      window.dataLayer.push({event:'phone_click', phone_number:'678-571-7028', page_context:pageContext});
    });
  });
  document.querySelectorAll('a[href^="sms:"]').forEach(function(link){
    link.addEventListener('click', function(){
      window.dataLayer = window.dataLayer || [];
      window.dataLayer.push({event:'text_click', phone_number:'678-571-7028', page_context:pageContext});
    });
  });
  // The published site rewrites contact.html links to /contact, so match both.
  document.querySelectorAll('a[href*="contact"]').forEach(function(link){
    const target = link.getAttribute('href').split(/[?#]/)[0];
    if(!/(?:^|\/)contact(?:\.html)?$/.test(target)) return;
    link.addEventListener('click', function(){
      const context = {captured_at:Date.now(), page_context:pageContext};
      try { window.sessionStorage.setItem(estimateContextKey, JSON.stringify(context)); } catch(error) {}
      window.dataLayer = window.dataLayer || [];
      window.dataLayer.push({
        event:'estimate_cta_click',
        page_context:pageContext,
        landing_page:typeof source.landing_page === 'string' ? source.landing_page : '',
        utm_source:typeof source.utm_source === 'string' ? source.utm_source : '',
        utm_medium:typeof source.utm_medium === 'string' ? source.utm_medium : '',
        utm_campaign:typeof source.utm_campaign === 'string' ? source.utm_campaign : ''
      });
    });
  });
});
