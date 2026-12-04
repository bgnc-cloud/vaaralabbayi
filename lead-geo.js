// lead-geo.js — State / District / Mandal-or-City pickers for the public lead forms
// (contact.html, enquiry.html and vipl/lead-form.html). Lists come from the get-lead-geo Edge
// Function on the FBC Network project, a public read-only function that needs no auth header.
//
//   POST {}              -> { states: [{ id, code, name }] }                  (multi-state reply)
//                        or { state: { id, name }, districts: [{ id, name }] } (current one-state reply)
//   POST { state_id }    -> { districts: [{ id, name }] }
//   POST { district_id } -> { mandals: [{ id, name, division }] }   (sorted by name)
//
// The visitor must choose a state first; the district list is then that state's districts.
// Both replies to POST {} are understood, so the forms work before and after get-lead-geo learns
// about more than one state: with the current reply the one state is the only choice and its
// districts come in the same reply.
//
// The states list, each state's districts and each district's mandals are cached in memory for
// the page session. A failed load is not cached, so "Try again" asks the server again.
(function () {
  const ENDPOINT = 'https://uwoptohruurhbhatwkiz.supabase.co/functions/v1/get-lead-geo';
  const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const isItem = x => x && typeof x.id === 'string' && UUID_RE.test(x.id) && typeof x.name === 'string' && x.name.trim();
  const byName = (a, b) => a.name.localeCompare(b.name, 'en');

  async function call(body) {
    const res = await fetch(ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!res.ok) throw new Error('get-lead-geo HTTP ' + res.status);
    return res.json();
  }

  const districtsCache = new Map(); // state id -> Promise<[{ id, name }]>

  let statesPromise = null;
  function getStates() {
    if (!statesPromise) {
      statesPromise = call({}).then(d => {
        if (d && Array.isArray(d.states)) {
          const states = d.states.filter(isItem).sort(byName);
          if (!states.length) throw new Error('get-lead-geo: no states');
          return states;
        }
        // Current one-state reply: that state is the only choice, and its districts are already here.
        if (d && isItem(d.state) && Array.isArray(d.districts)) {
          const districts = d.districts.filter(isItem);
          if (!districts.length) throw new Error('get-lead-geo: no districts');
          districtsCache.set(d.state.id, Promise.resolve(districts));
          return [d.state];
        }
        throw new Error('get-lead-geo: bad states reply');
      });
      statesPromise.catch(() => { statesPromise = null; });
    }
    return statesPromise;
  }

  function getDistricts(stateId) {
    if (!districtsCache.has(stateId)) {
      const p = call({ state_id: stateId }).then(d => {
        if (!d || !Array.isArray(d.districts)) throw new Error('get-lead-geo: bad districts reply');
        // A server that ignores state_id answers with its one state: never show another state's districts.
        if (d.state && (!isItem(d.state) || d.state.id !== stateId)) throw new Error('get-lead-geo: districts for another state');
        const districts = d.districts.filter(isItem);
        if (!districts.length) throw new Error('get-lead-geo: no districts');
        return districts;
      });
      p.catch(() => districtsCache.delete(stateId));
      districtsCache.set(stateId, p);
    }
    return districtsCache.get(stateId);
  }

  const mandalsCache = new Map(); // district id -> Promise<[{ id, name, division }]>
  function getMandals(districtId) {
    if (!mandalsCache.has(districtId)) {
      const p = call({ district_id: districtId }).then(d => {
        if (!d || !Array.isArray(d.mandals)) throw new Error('get-lead-geo: bad mandals reply');
        return d.mandals.filter(isItem);
      });
      p.catch(() => mandalsCache.delete(districtId));
      mandalsCache.set(districtId, p);
    }
    return mandalsCache.get(districtId);
  }

  // A message is a plain string, or { en, te } on the bilingual site. Both languages are rendered
  // as .eng / .tel spans so the site's language toggle switches them like any other text.
  function isTe() { return document.body.classList.contains('te'); }
  function textOf(msg) { return typeof msg === 'string' ? msg : (isTe() ? (msg.te || msg.en) : msg.en); }
  function appendMsg(parent, msg) {
    if (typeof msg === 'string') { parent.appendChild(document.createTextNode(msg)); return; }
    const en = document.createElement('span'); en.className = 'eng'; en.textContent = msg.en;
    const te = document.createElement('span'); te.className = 'tel'; te.textContent = msg.te || msg.en;
    en.style.display = isTe() ? 'none' : '';
    te.style.display = isTe() ? 'inline' : 'none';
    parent.append(en, te);
  }

  function placeholder(sel, msg) {
    const o = document.createElement('option');
    o.value = ''; o.textContent = textOf(msg);
    sel.replaceChildren(o);
  }

  // State-step messages, used when a page does not give its own (each page gives them in its languages).
  const STATE_TEXT = {
    chooseState: { en: 'Choose your state', te: 'మీ రాష్ట్రాన్ని ఎంచుకోండి' },
    districtFirst: { en: 'Choose a state first', te: 'ముందుగా రాష్ట్రాన్ని ఎంచుకోండి' },
    loadingStates: { en: 'Loading states…', te: 'రాష్ట్రాలు లోడ్ అవుతున్నాయి…' },
    statesFailed: { en: 'We could not load the list of states, so the form cannot be sent yet.', te: 'రాష్ట్రాల జాబితా లోడ్ కాలేదు, కాబట్టి ఫారమ్ ఇంకా పంపలేము.' },
    waitStates: { en: 'The list of states is still loading. Please wait a moment.', te: 'రాష్ట్రాల జాబితా ఇంకా లోడ్ అవుతోంది. దయచేసి కొద్దిసేపు ఆగండి.' },
    needState: { en: 'Please choose your state.', te: 'దయచేసి మీ రాష్ట్రాన్ని ఎంచుకోండి.' },
  };

  // Which field a check() key is about: 'state', 'district' or 'mandal'.
  function fieldFor(key) {
    if (key === 'needState' || key === 'waitStates' || key === 'statesFailed') return 'state';
    if (key === 'needDistrict' || key === 'waitDistricts' || key === 'districtsFailed') return 'district';
    return 'mandal';
  }

  // opts: { stateSel, districtSel, mandalSel, stateStatusEl (optional, defaults to statusEl),
  //         statusEl, mandalStatusEl, requiredMarks (elements showing the Mandal / City "*"),
  //         t (messages, see the pages), classes: { status, error, retry } }
  function attach(opts) {
    const { stateSel, districtSel, mandalSel, statusEl, mandalStatusEl } = opts;
    const stateStatusEl = opts.stateStatusEl || statusEl;
    const t = Object.assign({}, STATE_TEXT, opts.t);
    const cls = Object.assign({ status: 'geo-status', error: 'geo-error', retry: 'geo-retry' }, opts.classes || {});
    const marks = Array.from(opts.requiredMarks || []);
    let statesState = 'loading';    // loading | ready | failed
    let districtsState = 'idle';    // idle (no state) | loading | ready | failed
    let mandalsState = 'idle';      // idle (no district) | loading | ready | failed
    let mandalRequired = false;
    let districtToken = 0;          // ignores replies for a state that is no longer selected
    let token = 0;                  // ignores replies for a district that is no longer selected

    function show(el, kind, msg, retry) {
      el.replaceChildren();
      el.hidden = !msg;
      if (!msg) return;
      el.className = kind === 'error' ? cls.error : cls.status;
      el.setAttribute('role', kind === 'error' ? 'alert' : 'status');
      appendMsg(el, msg);
      if (retry) {
        const b = document.createElement('button');
        b.type = 'button'; b.className = cls.retry;
        appendMsg(b, t.retry);
        b.addEventListener('click', retry);
        el.appendChild(document.createTextNode(' '));
        el.appendChild(b);
      }
    }

    function resetMandal() {
      token++;
      mandalsState = 'idle';
      placeholder(mandalSel, t.mandalFirst);
      mandalSel.disabled = true;
      show(mandalStatusEl, null, null);
    }

    function resetDistrict() {
      districtToken++;
      districtsState = 'idle';
      placeholder(districtSel, t.districtFirst);
      districtSel.disabled = true;
      show(statusEl, null, null);
      resetMandal();
    }

    function loadStates() {
      statesState = 'loading';
      stateSel.disabled = true;
      placeholder(stateSel, t.loading);
      resetDistrict();
      show(stateStatusEl, 'status', t.loadingStates);
      getStates().then(states => {
        // No state is chosen for the visitor, even when there is only one: State is a required choice.
        placeholder(stateSel, t.chooseState);
        for (const s of states) {
          const o = document.createElement('option');
          o.value = s.id; o.textContent = s.name;
          stateSel.appendChild(o);
        }
        stateSel.disabled = false;
        statesState = 'ready';
        show(stateStatusEl, null, null);
      }).catch(() => {
        statesState = 'failed';
        placeholder(stateSel, t.unavailable);
        show(stateStatusEl, 'error', t.statesFailed, () => { loadStates(); stateSel.focus(); });
      });
    }

    function loadDistricts() {
      const id = stateSel.value;
      resetDistrict();
      if (!id) return;
      const mine = districtToken;
      districtsState = 'loading';
      placeholder(districtSel, t.loading);
      show(statusEl, 'status', t.loadingDistricts);
      getDistricts(id).then(districts => {
        if (mine !== districtToken) return;
        placeholder(districtSel, t.chooseDistrict);
        for (const d of districts) {
          const o = document.createElement('option');
          o.value = d.id; o.textContent = d.name;
          districtSel.appendChild(o);
        }
        districtSel.disabled = false;
        districtsState = 'ready';
        show(statusEl, null, null);
      }).catch(() => {
        if (mine !== districtToken) return;
        districtsState = 'failed';
        placeholder(districtSel, t.unavailable);
        show(statusEl, 'error', t.districtsFailed, () => { loadDistricts(); districtSel.focus(); });
      });
    }

    function loadMandals() {
      const id = districtSel.value;
      resetMandal();
      if (!id) return;
      const mine = token;
      mandalsState = 'loading';
      placeholder(mandalSel, t.loading);
      show(mandalStatusEl, 'status', t.loadingMandals);
      getMandals(id).then(mandals => {
        if (mine !== token) return;
        // Group by division (Telugu-neutral: division names come from the database as they are).
        const groups = new Map();
        for (const m of mandals) {
          const key = m.division && String(m.division).trim() ? String(m.division).trim() : '';
          if (!groups.has(key)) groups.set(key, []);
          groups.get(key).push(m);
        }
        const keys = Array.from(groups.keys()).sort((a, b) => (a === '') - (b === '') || a.localeCompare(b, 'en'));
        placeholder(mandalSel, mandals.length ? t.chooseMandal : t.noMandals);
        for (const k of keys) {
          const g = document.createElement('optgroup');
          g.label = k || textOf(t.otherDivision);
          for (const m of groups.get(k)) {
            const o = document.createElement('option');
            o.value = m.id; o.textContent = m.name;
            g.appendChild(o);
          }
          mandalSel.appendChild(g);
        }
        mandalSel.disabled = !mandals.length;
        mandalsState = 'ready';
        show(mandalStatusEl, null, null);
      }).catch(() => {
        if (mine !== token) return;
        mandalsState = 'failed';
        placeholder(mandalSel, t.unavailable);
        show(mandalStatusEl, 'error', t.mandalsFailed, () => { loadMandals(); mandalSel.focus(); });
      });
    }

    function setMandalRequired(on) {
      mandalRequired = !!on;
      mandalSel.required = mandalRequired;
      mandalSel.setAttribute('aria-required', mandalRequired ? 'true' : 'false');
      marks.forEach(m => { m.hidden = !mandalRequired; });
    }

    stateSel.required = true;
    stateSel.setAttribute('aria-required', 'true');
    stateSel.addEventListener('change', loadDistricts);
    districtSel.required = true;
    districtSel.setAttribute('aria-required', 'true');
    districtSel.addEventListener('change', loadMandals);
    setMandalRequired(false);
    loadStates();

    return {
      setMandalRequired,
      // null when the area part of the form may be sent, otherwise the key of the message in t.
      check() {
        if (statesState === 'loading') return 'waitStates';
        if (statesState === 'failed') return 'statesFailed';
        if (!stateSel.value) return 'needState';
        if (districtsState === 'loading') return 'waitDistricts';
        if (districtsState === 'failed') return 'districtsFailed';
        if (!districtSel.value) return 'needDistrict';
        if (mandalSel.value) return null;
        if (!mandalRequired) return null;
        if (mandalsState === 'loading') return 'waitMandals';
        if (mandalsState === 'failed') return 'mandalsFailed';
        return 'needMandal';
      },
      text(key) { return t[key]; },
      focusFor(key) { ({ state: stateSel, district: districtSel, mandal: mandalSel })[fieldFor(key)].focus(); },
      values() { return { state_id: stateSel.value || null, district_id: districtSel.value || null, mandal_id: mandalSel.value || null }; },
      clear() { if (statesState === 'ready') { stateSel.value = ''; resetDistrict(); } },
    };
  }

  // getStates / getDistricts are also used on their own (vipl/leads-crm.html filters).
  window.LeadGeo = { attach, textOf, fieldFor, getStates, getDistricts };
})();
