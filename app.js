// ============ LANGUAGE DETECTION ============
function detectLang() {
    const params = new URLSearchParams(window.location.search);
    const urlLang = params.get('lang');
    if (urlLang && SUPPORTED_LANGS.includes(urlLang)) return urlLang;
    const nav = (navigator.language || navigator.userLanguage || '').toLowerCase();
    for (const lang of SUPPORTED_LANGS) {
        if (nav.startsWith(lang)) return lang;
    }
    return DEFAULT_LANG;
}
const CURRENT_LANG = detectLang();
const T = I18N[CURRENT_LANG];

// ============ STATIC TRANSLATIONS ============
function translateStaticText() {
    document.documentElement.lang = T.htmlLang;
    document.title = T.docTitle;
    document.querySelectorAll('[data-i18n]').forEach(el => {
        const val = T.ui[el.getAttribute('data-i18n')];
        if (val !== undefined) el.textContent = val;
    });
    document.querySelectorAll('[data-i18n-placeholder]').forEach(el => {
        const val = T.ui[el.getAttribute('data-i18n-placeholder')];
        if (val !== undefined) el.placeholder = val;
    });
}

function populateSelect(selectEl, placeholderLabel, options, currentValue) {
    const ph = placeholderLabel !== null ? `<option value="">${placeholderLabel}</option>` : '';
    selectEl.innerHTML = ph + options.map(o => `<option value="${o.value}">${o.label}</option>`).join('');
    if (currentValue && options.some(o => o.value === currentValue)) selectEl.value = currentValue;
}

// ============ STATE ============
const state = {
    sport: 'ski',
    duration: '2',
    participants: 1,
    days: 1,
    lessons: [],
    prices: {
        ski: { '2': {base:100,additional:40}, '3': {base:140,additional:50}, 'full': {base:250,additional:80} },
        snowboard: { '2': {base:100,additional:40}, '3': {base:140,additional:50}, 'full': {base:250,additional:80} },
        kids: { 'full': 150, 'half-lunch': 110, 'half-nolunch': 90 }
    },
    getDiscount: function() {
        if (this.sport === 'kids') {
            if (this.days >= 7) return 0.15;
            if (this.days >= 5) return 0.10;
            return 0;
        }
        if (this.days >= 8) return 0.20;
        if (this.days >= 6) return 0.15;
        if (this.days >= 4) return 0.10;
        return 0;
    },
    getTimeSlots: function() {
        if (this.sport === 'kids') return ['10:30'];
        if (this.duration === '2') return ['10:00','11:00','12:00','13:00','14:00','15:00'];
        if (this.duration === '3') return ['10:00','11:00','12:00','13:00','14:00'];
        if (this.duration === 'full') return ['10:00'];
        return ['10:00','11:00','12:00','13:00','14:00','15:00','16:00'];
    },
    bookingPeriod: {
        startDate: new Date('2026-12-24'),
        endDate: new Date('2027-04-10')
    }
};

// ============ AVAILABILITY ============
const AVAILABILITY_API_URL = 'https://script.google.com/macros/s/AKfycbyzf3hmuOVckf_3Td9ca-zD-Ruov_gK0JpDYK3L2fH882eNG_4YJczTfkmiHrOnojyVwQ/exec';
const BOOKING_WEBHOOK_SECRET = '034f9ba3335b35e8f7eba1d58b7d2be93762e36d415e5396cc20aa962b3401f5';
const availabilityCache = new Map();

async function checkTimeSlotAvailability(dateStr, sport, duration, time) {
    const key = `${dateStr}_${sport}_${duration}_${time}`;
    if (availabilityCache.has(key)) return availabilityCache.get(key);
    try {
        const r = await fetch(`${AVAILABILITY_API_URL}?date=${dateStr}&sport=${sport}&duration=${duration}&time=${time}`);
        if (!r.ok) throw new Error(r.status);
        const d = await r.json();
        availabilityCache.set(key, d.available);
        return d.available;
    } catch (e) {
        console.error('Slot check failed:', e);
        availabilityCache.set(key, true);
        return true;
    }
}

async function getAvailableTimeSlots(dateStr, sport, duration) {
    const key = `${dateStr}_${sport}_${duration}`;
    if (availabilityCache.has(key)) return availabilityCache.get(key);
    try {
        const ctrl = new AbortController();
        const tid = setTimeout(() => ctrl.abort(), 10000);
        const r = await fetch(`${AVAILABILITY_API_URL}?action=getAvailableSlots&date=${dateStr}&sport=${sport}&duration=${duration}`, { signal: ctrl.signal });
        clearTimeout(tid);
        if (!r.ok) throw new Error(r.status);
        const d = await r.json();
        availabilityCache.set(key, d.availableSlots);
        return d.availableSlots;
    } catch (e) {
        console.error('Batch slots failed:', e);
        try {
            const slots = state.getTimeSlots();
            const available = [];
            for (const t of slots) {
                if (await checkTimeSlotAvailability(dateStr, sport, duration, t)) available.push(t);
            }
            availabilityCache.set(key, available);
            return available;
        } catch (e2) {
            const fallback = state.getTimeSlots();
            availabilityCache.set(key, fallback);
            return fallback;
        }
    }
}

let phoneInput;
let paypalButtons;
emailjs.init('gb9ZTULk6-ghDTZuV');

// ============ INIT ============
document.addEventListener('DOMContentLoaded', function() {
    translateStaticText();
    const phoneEl = document.querySelector('#phone');
    if (phoneEl) {
        phoneInput = window.intlTelInput(phoneEl, {
            initialCountry: 'ge',
            preferredCountries: ['ge','us','ru'],
            utilsScript: 'https://cdnjs.cloudflare.com/ajax/libs/intl-tel-input/17.0.8/js/utils.js'
        });
    }
    initStep1();
    updatePrices();
    document.documentElement.style.visibility = 'visible';
    document.body.style.visibility = 'visible';
});

// ============ HELPERS ============
function populateParticipantsSelect(sel, val) {
    const opts = [];
    for (let i = 1; i <= 4; i++) opts.push({ value: String(i), label: T.participantsLabel(i) });
    populateSelect(sel, null, opts, String(val));
}
function populateKidsSelect(sel, val) {
    const opts = [];
    for (let i = 1; i <= 4; i++) opts.push({ value: String(i), label: T.kidsLabel(i) });
    populateSelect(sel, null, opts, String(val));
}
function populateDaysSelect(sel, val) {
    const opts = [];
    for (let i = 1; i <= 7; i++) opts.push({ value: String(i), label: T.daysLabel(i) });
    populateSelect(sel, null, opts, String(val));
}
function formatDateStr(date) {
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, '0');
    const d = String(date.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
}
function formatDateShort(dateStr) {
    const date = new Date(dateStr + 'T00:00:00');
    return `${date.getDate()} ${T.monthNamesShort[date.getMonth()]}`;
}
function formatDate(dateStr) {
    const date = new Date(dateStr + 'T00:00:00');
    return date.toLocaleDateString(T.dateLocale, { month: 'short', day: 'numeric', year: 'numeric' });
}
function getMinDate() {
    const start = new Date(state.bookingPeriod.startDate); start.setHours(0,0,0,0);
    const today = new Date(); today.setHours(0,0,0,0);
    return formatDateStr(new Date(Math.max(start.getTime(), today.getTime())));
}
function getMaxDate() {
    return formatDateStr(state.bookingPeriod.endDate);
}
function getDurationBadge() {
    if (state.sport === 'kids') {
        if (state.duration === 'full') return CURRENT_LANG === 'ru' ? 'ПОЛНЫЙ' : 'FULL';
        if (state.duration === 'half-lunch') return CURRENT_LANG === 'ru' ? 'С ОБЕДОМ' : 'W/ LUNCH';
        if (state.duration === 'half-nolunch') return CURRENT_LANG === 'ru' ? 'БЕЗ ОБЕДА' : 'NO LUNCH';
        return CURRENT_LANG === 'ru' ? 'ПОЛДНЯ' : 'HALF';
    }
    if (state.duration === '2') return CURRENT_LANG === 'ru' ? '2Ч' : '2H';
    if (state.duration === '3') return CURRENT_LANG === 'ru' ? '3Ч' : '3H';
    if (state.duration === 'full') return CURRENT_LANG === 'ru' ? 'ДЕНЬ' : 'DAY';
    return '';
}

// ============ STEP 1 ============
function initStep1() {
    populateSelect(document.getElementById('duration'), null, T.durationOptions, state.duration);
    populateSelect(document.getElementById('kidsDurationSelect'), null, T.kidsDurationOptions, state.duration);
    populateParticipantsSelect(document.getElementById('participants'), state.participants);
    populateKidsSelect(document.getElementById('kids'), state.participants);
    populateDaysSelect(document.getElementById('days'), state.days);
    populateDaysSelect(document.getElementById('kidsDaysSlider'), state.days);

    syncLessonsCount();

    const tabs = document.querySelectorAll('.tab');
    tabs.forEach(tab => {
        tab.addEventListener('click', function(e) {
            e.preventDefault();
            tabs.forEach(t => t.classList.remove('active'));
            this.classList.add('active');
            state.sport = this.dataset.sport;
            if (state.sport === 'kids') {
                document.getElementById('skiSnowboardFields').style.display = 'none';
                document.getElementById('kidsFields').style.display = 'flex';
                state.duration = 'full';
                document.getElementById('kidsDurationSelect').value = 'full';
            } else {
                document.getElementById('skiSnowboardFields').style.display = 'flex';
                document.getElementById('kidsFields').style.display = 'none';
                state.duration = '2';
                document.getElementById('duration').value = '2';
            }
            availabilityCache.clear();
            clearTimesOnConfigChange();
            updatePrices();
            renderLessonsStack();
        });
    });

    document.getElementById('duration').addEventListener('change', function() {
        state.duration = this.value;
        availabilityCache.clear();
        clearTimesOnConfigChange();
        updatePrices();
        renderLessonsStack();
    });
    document.getElementById('kidsDurationSelect').addEventListener('change', function() {
        state.duration = this.value;
        availabilityCache.clear();
        clearTimesOnConfigChange();
        updatePrices();
        renderLessonsStack();
    });
    document.getElementById('participants').addEventListener('change', function() {
        state.participants = parseInt(this.value);
        updatePrices();
    });
    document.getElementById('kids').addEventListener('change', function() {
        state.participants = parseInt(this.value);
        updatePrices();
    });
    document.getElementById('days').addEventListener('change', function() {
        state.days = parseInt(this.value);
        syncLessonsCount();
        updatePrices();
        renderLessonsStack();
    });
    document.getElementById('kidsDaysSlider').addEventListener('change', function() {
        state.days = parseInt(this.value);
        syncLessonsCount();
        updatePrices();
        renderLessonsStack();
    });

    document.getElementById('nextToStep2').addEventListener('click', function() {
        if (!allLessonsComplete()) {
            alert(T.alerts.completeAllLessons);
            return;
        }
        initStep2();
        showStep('step2');
    });

    renderLessonsStack();
}

function syncLessonsCount() {
    const target = state.days;
    const cur = state.lessons.length;
    if (cur < target) {
        for (let i = cur; i < target; i++) {
            state.lessons.push({ number: i + 1, date: null, time: null });
        }
    } else if (cur > target) {
        state.lessons = state.lessons.slice(0, target);
    }
}

function clearTimesOnConfigChange() {
    state.lessons.forEach(l => { l.time = null; });
}

function allLessonsComplete() {
    return state.lessons.length > 0 && state.lessons.every(l => l.date && l.time);
}

// ============ LESSONS STACK (each lesson = own date+time block) ============
function renderLessonsStack() {
    const stack = document.getElementById('lessonsStack');
    if (!stack) return;
    stack.innerHTML = '';

    state.lessons.forEach((lesson, idx) => {
        const block = document.createElement('div');
        block.className = 'lesson-block';
        block.dataset.lessonIndex = String(idx);

        // header
        const header = document.createElement('div');
        header.className = 'lesson-block-header';

        const num = document.createElement('div');
        num.className = 'lesson-num';
        num.textContent = T.calendar.dayLabel(lesson.number);
        header.appendChild(num);

        const done = document.createElement('div');
        done.className = 'lesson-done';
        done.textContent = lesson.date && lesson.time
            ? `${formatDateShort(lesson.date)} ${lesson.time}`
            : lesson.date
                ? formatDateShort(lesson.date)
                : '';
        header.appendChild(done);

        block.appendChild(header);

        // date input
        const dateInput = document.createElement('input');
        dateInput.type = 'date';
        dateInput.className = 'date-input';
        dateInput.min = getMinDate();
        dateInput.max = getMaxDate();
        if (lesson.date) dateInput.value = lesson.date;
        dateInput.addEventListener('change', (e) => {
            onLessonDateChange(idx, e.target.value);
        });
        block.appendChild(dateInput);

        // slots container
        const slotsEl = document.createElement('div');
        slotsEl.className = 'time-slots-compact';
        slotsEl.id = `timeSlots_${idx}`;
        block.appendChild(slotsEl);

        stack.appendChild(block);

        // async fill slots
        renderSlotsInto(slotsEl, idx);
    });
}

function updateLessonHeader(idx) {
    const lesson = state.lessons[idx];
    if (!lesson) return;
    const block = document.querySelector(`.lesson-block[data-lesson-index="${idx}"]`);
    if (!block) return;
    const done = block.querySelector('.lesson-done');
    if (!done) return;
    done.textContent = lesson.date && lesson.time
        ? `${formatDateShort(lesson.date)} ${lesson.time}`
        : lesson.date
            ? formatDateShort(lesson.date)
            : '';
}

function onLessonDateChange(idx, dateStr) {
    const lesson = state.lessons[idx];
    if (!lesson) return;

    if (!dateStr) {
        lesson.date = null;
        lesson.time = null;
        updateLessonHeader(idx);
        const slotsEl = document.getElementById(`timeSlots_${idx}`);
        if (slotsEl) renderSlotsInto(slotsEl, idx);
        return;
    }

    const min = getMinDate();
    const max = getMaxDate();
    if (dateStr < min || dateStr > max) {
        alert(T.ui['date.error']);
        const block = document.querySelector(`.lesson-block[data-lesson-index="${idx}"]`);
        if (block) {
            const di = block.querySelector('.date-input');
            if (di) di.value = lesson.date || '';
        }
        return;
    }

    lesson.date = dateStr;
    lesson.time = null;
    updateLessonHeader(idx);

    const slotsEl = document.getElementById(`timeSlots_${idx}`);
    if (slotsEl) renderSlotsInto(slotsEl, idx);

    state.lessons.forEach((l, i) => {
        if (i !== idx && l.date === dateStr) {
            const el = document.getElementById(`timeSlots_${i}`);
            if (el) renderSlotsInto(el, i);
        }
    });
}

async function renderSlotsInto(container, idx) {
    const lesson = state.lessons[idx];
    if (!lesson || !lesson.date) {
        container.innerHTML = `<div class="loading-message">${T.ui['timeSlots.selectDate']}</div>`;
        return;
    }

    container.innerHTML = `<div class="loading-message"><div class="loading-spinner-small"></div><div>${T.ui['timeSlots.loading']}</div></div>`;

    try {
        const available = await getAvailableTimeSlots(lesson.date, state.sport, state.duration);
        const allSlots = state.getTimeSlots();
        const freeSlots = allSlots.filter(s => available.includes(s));

        if (freeSlots.length === 0) {
            container.innerHTML = `<div class="loading-message">${T.ui['timeSlots.noSlots']}</div>`;
            return;
        }

        container.innerHTML = '';
        const badgeText = getDurationBadge();

        freeSlots.forEach(time => {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'time-slot';

            const timeEl = document.createElement('span');
            timeEl.className = 'time-slot-time';
            timeEl.textContent = time;
            btn.appendChild(timeEl);

            if (badgeText) {
                const badgeEl = document.createElement('span');
                badgeEl.className = 'time-slot-badge';
                badgeEl.textContent = badgeText;
                btn.appendChild(badgeEl);
            }

            if (!isTimeSlotAvailableForLesson(time, idx)) {
                btn.classList.add('disabled');
                btn.disabled = true;
            }
            if (lesson.time === time) btn.classList.add('selected');
            if (!btn.disabled) {
                btn.addEventListener('click', () => selectTimeForLesson(idx, time));
            }
            container.appendChild(btn);
        });
    } catch (e) {
        console.error('Error loading slots:', e);
        container.innerHTML = `<div class="loading-message">${T.ui['timeSlots.error']}</div>`;
    }
}

function isTimeSlotAvailableForLesson(time, lessonIdx) {
    const lesson = state.lessons[lessonIdx];
    if (!lesson || !lesson.date) return true;
    for (let i = 0; i < state.lessons.length; i++) {
        if (i === lessonIdx) continue;
        const other = state.lessons[i];
        if (!other.date || !other.time) continue;
        if (other.date !== lesson.date) continue;
        const otherStart = parseInt(other.time.split(':')[0]);
        const curStart = parseInt(time.split(':')[0]);
        let dur = 1;
        if (state.duration === '2') dur = 2;
        else if (state.duration === '3') dur = 3;
        else if (state.duration === 'full') dur = 7;
        const otherEnd = otherStart + dur;
        const curEnd = curStart + dur;
        if (curStart < otherEnd && curEnd > otherStart) return false;
    }
    return true;
}

async function selectTimeForLesson(idx, time) {
    const lesson = state.lessons[idx];
    if (!lesson || !lesson.date) return;
    const isAvailable = await checkTimeSlotAvailability(lesson.date, state.sport, state.duration, time);
    if (!isAvailable) {
        alert(T.alerts.slotUnavailable);
        return;
    }
    lesson.time = time;
    updateLessonHeader(idx);

    const slotsEl = document.getElementById(`timeSlots_${idx}`);
    if (slotsEl) renderSlotsInto(slotsEl, idx);

    state.lessons.forEach((l, i) => {
        if (i !== idx && l.date === lesson.date) {
            const el = document.getElementById(`timeSlots_${i}`);
            if (el) renderSlotsInto(el, i);
        }
    });
}

// ============ PRICE / SUMMARY ============
function calculatePrice() {
    let totalPrice = 0;
    if (state.sport === 'kids') {
        const pricePerDay = state.prices.kids[state.duration] * state.participants;
        const fullPriceDays = Math.min(4, state.days);
        totalPrice = pricePerDay * fullPriceDays;
        if (state.days > 4) {
            const discountRate = state.getDiscount();
            totalPrice += pricePerDay * (1 - discountRate) * (state.days - 4);
        }
    } else {
        const cfg = state.prices[state.sport][state.duration];
        let pricePerDay = cfg.base;
        if (state.participants > 1) pricePerDay += (state.participants - 1) * cfg.additional;
        const fullPriceDays = Math.min(3, state.days);
        totalPrice = pricePerDay * fullPriceDays;
        if (state.days > 3) {
            const discountRate = state.getDiscount();
            totalPrice += pricePerDay * (1 - discountRate) * (state.days - 3);
        }
    }
    totalPrice = Math.round(totalPrice);
    const depositPrice = Math.round(totalPrice * 0.2);
    const remainingPrice = totalPrice - depositPrice;
    const discountRate = state.getDiscount();
    let discountAmount = 0;
    if (discountRate > 0) {
        if (state.sport === 'kids') {
            const pricePerDay = state.prices.kids[state.duration] * state.participants;
            discountAmount = Math.round(pricePerDay * discountRate * (state.days - 4));
        } else {
            const cfg = state.prices[state.sport][state.duration];
            let pricePerDay = cfg.base;
            if (state.participants > 1) pricePerDay += (state.participants - 1) * cfg.additional;
            discountAmount = Math.round(pricePerDay * discountRate * (state.days - 3));
        }
    }
    return { totalPrice, depositPrice, remainingPrice, discountAmount, discountRate };
}

function updatePrices() {
    const prices = calculatePrice();
    ['', 'Step2'].forEach(suffix => {
        const t = document.getElementById(`totalPrice${suffix}`);
        const d = document.getElementById(`depositPrice${suffix}`);
        const r = document.getElementById(`remainingPrice${suffix}`);
        if (t) t.textContent = `$${prices.totalPrice}`;
        if (d) d.textContent = `$${prices.depositPrice}`;
        if (r) r.textContent = `$${prices.remainingPrice}`;
    });
    updateSummary();
    const discountEls = ['discountInfo', 'discountInfoStep2'];
    if (prices.discountRate > 0) {
        let text = '';
        if (state.sport === 'kids') {
            if (prices.discountRate === 0.15) text = T.discountTextKids15(state.days, prices.discountAmount);
            else if (prices.discountRate === 0.10) text = T.discountTextKids10(prices.discountAmount);
        } else {
            const pct = (prices.discountRate * 100).toFixed(0);
            text = T.discountTextGeneral(pct, T.discountRange[prices.discountRate], prices.discountAmount);
        }
        discountEls.forEach(id => {
            const el = document.getElementById(id);
            if (el) { el.textContent = text; el.classList.add('show'); }
        });
    } else {
        discountEls.forEach(id => {
            const el = document.getElementById(id);
            if (el) el.classList.remove('show');
        });
    }
}

function updateSummary() {
    const sportName = T.sportNamePrepositional[state.sport];
    let durationText = state.sport === 'kids'
        ? T.kidsDurationDisplay[state.duration]
        : (CURRENT_LANG === 'ru'
            ? `Занятие на ${sportName} ${T.durationDisplay[state.duration]}`
            : `${T.durationDisplay[state.duration]} ${sportName} Lesson`);
    const participantText = state.sport === 'kids' ? T.kidsLabel(state.participants) : T.participantsLabel(state.participants);
    const detailsText = T.summaryDetails(participantText, state.days);
    ['step1','step2'].forEach(step => {
        const t = document.getElementById(`${step}SummaryTitle`);
        const d = document.getElementById(`${step}SummaryDetails`);
        if (t) t.textContent = durationText;
        if (d) d.textContent = detailsText;
    });
}

// ============ STEP 2 ============
function initStep2() {
    updateStep2Fields();
    document.getElementById('backToStep1').onclick = function() { showStep('step1'); };
    const paypalContainer = document.getElementById('paypal-button-container');
    paypalContainer.innerHTML = '';
    initPayPal();
}

function updateStep2Fields() {
    const ageInput = document.getElementById('age');
    const skillSelect = document.getElementById('skillLevel');
    const languageSelect = document.getElementById('language');
    const curSkill = skillSelect.value;
    const curLang = languageSelect.value;
    if (state.sport === 'kids') {
        ageInput.min = 5; ageInput.max = 13;
        populateSelect(skillSelect, T.skillLevelOptions.placeholder, T.skillLevelOptions.kids, curSkill);
        populateSelect(languageSelect, T.languageOptions.placeholder, T.languageOptions.kids, curLang);
    } else {
        ageInput.min = 5; ageInput.max = 80;
        populateSelect(skillSelect, T.skillLevelOptions.placeholder, T.skillLevelOptions.adult, curSkill);
        populateSelect(languageSelect, T.languageOptions.placeholder, T.languageOptions.adult, curLang);
    }
}

function validateForm() {
    let ok = true;
    if (document.getElementById('fullName').value.trim() === '') { document.getElementById('fullNameError').classList.add('show'); ok = false; }
    else document.getElementById('fullNameError').classList.remove('show');
    if (!phoneInput || !phoneInput.isValidNumber()) { document.getElementById('phoneError').classList.add('show'); ok = false; }
    else document.getElementById('phoneError').classList.remove('show');
    const email = document.getElementById('email').value.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { document.getElementById('emailError').classList.add('show'); ok = false; }
    else document.getElementById('emailError').classList.remove('show');
    const age = parseInt(document.getElementById('age').value);
    if (isNaN(age) || age < 5 || age > 80) { document.getElementById('ageError').classList.add('show'); ok = false; }
    else document.getElementById('ageError').classList.remove('show');
    if (document.getElementById('skillLevel').value === '') { document.getElementById('skillLevelError').classList.add('show'); ok = false; }
    else document.getElementById('skillLevelError').classList.remove('show');
    if (document.getElementById('language').value === '') { document.getElementById('languageError').classList.add('show'); ok = false; }
    else document.getElementById('languageError').classList.remove('show');
    return ok;
}

function initPayPal() {
    const prices = calculatePrice();
    paypalButtons = paypal.Buttons({
        style: { layout: 'vertical', color: 'gold', shape: 'pill', label: 'paypal', height: 55 },
        createOrder: function(data, actions) {
            if (!validateForm()) { alert(T.alerts.fillRequired); return actions.reject(); }
            if (!allLessonsComplete()) { alert(T.alerts.completeAllLessons); return actions.reject(); }
            return actions.order.create({
                purchase_units: [{
                    description: T.paypalDescription(state.days, state.sport.toUpperCase()),
                    amount: { value: prices.depositPrice.toFixed(2), currency_code: 'USD' }
                }],
                application_context: { shipping_preference: 'NO_SHIPPING' }
            });
        },
        onApprove: function(data, actions) {
            showPaymentProcessing();
            return actions.order.capture().then(function(details) {
                sendBookingNotifications(details);
                setTimeout(showSuccess, 1000);
            });
        },
        onCancel: function() { alert(T.alerts.paymentCancelled); },
        onError: function(err) { console.error('PayPal Error:', err); alert(T.alerts.paymentError); }
    });
    if (paypalButtons.isEligible()) paypalButtons.render('#paypal-button-container');
}

// ============ NOTIFICATIONS ============
function generateBookingId() {
    return 'BK' + Date.now() + Math.random().toString(36).substr(2, 5).toUpperCase();
}

function sendBookingNotifications(paypalDetails) {
    const prices = calculatePrice();
    const bookingData = {
        bookingId: generateBookingId(),
        fullName: document.getElementById('fullName').value,
        phone: phoneInput.getNumber(),
        email: document.getElementById('email').value,
        age: document.getElementById('age').value,
        skillLevel: document.getElementById('skillLevel').value,
        language: document.getElementById('language').value,
        additionalInfo: document.getElementById('specialRequests').value || '',
        sport: state.sport,
        duration: state.duration,
        participants: state.participants,
        days: state.days,
        date: state.lessons[0].date,
        time: state.lessons[0].time,
        selectedDates: state.lessons.map(l => ({ date: l.date, time: l.time })),
        total: prices.totalPrice,
        deposit: prices.depositPrice,
        remaining: prices.remainingPrice,
        paymentStatus: 'COMPLETED',
        paymentId: paypalDetails.id,
        payerEmail: paypalDetails.payer.email_address
    };
    sendToBot(bookingData);
    sendEmailNotification(bookingData);
}

function sendToBot(bookingData) {
    const webhookUrl = 'https://skischoolgebot-production.up.railway.app/webhook/booking';
    const botData = {
        bookingId: bookingData.bookingId,
        fullName: bookingData.fullName,
        phone: bookingData.phone,
        email: bookingData.email,
        age: bookingData.age,
        skillLevel: bookingData.skillLevel,
        preferredLanguage: bookingData.language,
        additionalInfo: bookingData.additionalInfo,
        sport: bookingData.sport,
        duration: bookingData.duration,
        participants: bookingData.participants,
        days: bookingData.days,
        date: bookingData.date,
        time: bookingData.time,
        selectedDates: bookingData.selectedDates,
        total: bookingData.total,
        deposit: bookingData.deposit,
        remaining: bookingData.remaining,
        paymentStatus: 'COMPLETED',
        paymentId: bookingData.paymentId,
        payerEmail: bookingData.payerEmail
    };
    fetch(webhookUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Booking-Secret': BOOKING_WEBHOOK_SECRET },
        body: JSON.stringify(botData)
    }).catch(e => console.error('Bot error:', e));
}

function sendEmailNotification(data) {
    let datesText = data.selectedDates && data.selectedDates.length > 0
        ? data.selectedDates.map((dt, i) => T.emailScheduleLine(i, formatDate(dt.date), dt.time)).join('\n')
        : `${formatDate(data.date)} ${data.time}`;
    const sportName = T.sportNamePrepositional[data.sport];
    const durationText = data.sport === 'kids' ? T.kidsDurationDisplayWithHours[data.duration] : T.durationDisplay[data.duration];
    const calendarLinks = generateCalendarLinksOld(data);
    const L = T.emailLabels;
    const body = `
${T.emailIntro(durationText, sportName, data.participants, data.days)}

${L.scheduleHeader}
${datesText}

${L.paymentStatus}
${L.paymentId} ${data.paymentId}
${L.payerEmail} ${data.payerEmail}

${L.bookingId} ${data.bookingId}
${L.fullName} ${data.fullName}
${L.phone} ${data.phone}
${L.email} ${data.email}
${L.age} ${data.age}
${L.skillLevel} ${data.skillLevel}
${L.preferredLanguage} ${data.language}
${L.additionalInfo} ${data.additionalInfo || L.none}

${L.totalAmount} $${data.total}
${L.deposit} $${data.deposit}
${L.remaining} $${data.remaining}

${L.calendarLinks}
${calendarLinks}
    `.trim();
    const toEmail = 'info@skischool.ge';
    const subject = T.emailSubject(durationText, sportName);
    emailjs.send('service_0tuoznd', 'template_jiiwo1f', {
        to_email: toEmail, subject, message: body,
        from_name: data.fullName, from_email: data.email, phone: data.phone
    }).catch(err => {
        console.error('Email failed:', err);
        window.open(`mailto:${toEmail}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`, '_blank');
    });
}

function generateCalendarLinksOld(data) {
    if (!data.selectedDates || data.selectedDates.length === 0) return 'N/A';
    const DL = T.calendar.descriptionLabels;
    return data.selectedDates.map((lesson, i) => {
        const start = new Date(lesson.date + 'T' + lesson.time + ':00');
        const end = new Date(start);
        let dur = 2;
        if (data.duration === '3') dur = 3;
        else if (data.duration === 'full') dur = 8;
        else if (data.duration.includes('half')) dur = 4;
        end.setHours(start.getHours() + dur);
        const sportName = T.sportNamePrepositional[data.sport];
        const title = T.calendar.eventTitle(sportName, data.fullName);
        const description = `${DL.client} ${data.fullName}\n${DL.phone} ${data.phone}\n${DL.email} ${data.email}\n${DL.participants} ${data.participants}\n${DL.level} ${data.skillLevel}\n${DL.days} ${data.days}\n\n${DL.additionalInfo} ${data.additionalInfo || DL.none}\n\n${DL.meetingPoint}`;
        const params = new URLSearchParams({
            action: 'TEMPLATE', text: title,
            dates: `${formatGoogleDate(start)}/${formatGoogleDate(end)}`,
            details: description, location: T.calendar.location
        });
        return `${T.calendar.dayPrefix(i)} https://calendar.google.com/calendar/render?${params}`;
    }).join('\n');
}

function formatGoogleDate(date) {
    return date.toISOString().replace(/[-:]/g, '').split('.')[0] + 'Z';
}

// ============ UI ============
function showStep(stepId) {
    document.querySelectorAll('.form-section').forEach(s => s.classList.remove('active'));
    document.getElementById(stepId).classList.add('active');
}
function showPaymentProcessing() {
    document.querySelectorAll('.form-section').forEach(s => s.classList.remove('active'));
    document.getElementById('paymentProcessing').classList.add('active');
}
function showSuccess() {
    document.querySelectorAll('.form-section').forEach(s => s.classList.remove('active'));
    document.getElementById('successScreen').classList.add('active');
}