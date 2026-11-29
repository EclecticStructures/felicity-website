/* =========================================
   FELICITY CONTRACT FURNISHINGS
   Contact form handler — Cloudflare Pages Function
   Handles POST /api/contact and emails the submission to Shelley
   through Cloudflare Email Sending (REST API).

   Required settings (Pages project → Settings → Variables and Secrets):
     CF_ACCOUNT_ID        Cloudflare account ID
     CF_EMAIL_API_TOKEN   API token with "Email Sending: Edit"  (Encrypt = secret)
     CONTACT_TO           shelley@felicitycontract.com  (must be a verified destination address)
     CONTACT_FROM         forms@felicitycontractfurnishings.com  (domain onboarded to Email Sending)
   ========================================= */

const LIMITS = { name: 200, company: 200, email: 254, phone: 50, message: 5000 };
const MIN_FILL_MS = 2500; // humans take longer than this to fill the form

export async function onRequestPost({ request, env }) {
    const wantsJson = (request.headers.get('Accept') || '').includes('application/json');

    let form;
    try {
        form = await request.formData();
    } catch {
        return reply(wantsJson, 400, 'invalid');
    }

    const field = (key) => String(form.get(key) || '').trim();
    const data = {
        name:    field('name').slice(0, LIMITS.name),
        company: field('company').slice(0, LIMITS.company),
        email:   field('email').slice(0, LIMITS.email),
        phone:   field('phone').slice(0, LIMITS.phone),
        message: field('message').slice(0, LIMITS.message),
    };

    // Spam traps: a hidden field people never see, and a too-fast submit.
    // Bots get a normal "success" reply so they don't retry; nothing is sent.
    const startedAt = Number(field('started_at'));
    const tooFast = Number.isFinite(startedAt) && startedAt > 0 && Date.now() - startedAt < MIN_FILL_MS;
    if (field('website') || tooFast) {
        return reply(wantsJson, 200, 'sent');
    }

    if (!data.name || !isEmail(data.email)) {
        return reply(wantsJson, 400, 'invalid');
    }

    const missing = ['CF_ACCOUNT_ID', 'CF_EMAIL_API_TOKEN', 'CONTACT_TO', 'CONTACT_FROM'].filter((k) => !env[k]);
    if (missing.length) {
        console.error('Contact form not configured; missing:', missing.join(', '));
        return reply(wantsJson, 500, 'error');
    }

    const email = {
        from: env.CONTACT_FROM,
        to: env.CONTACT_TO,
        subject: `Website inquiry from ${oneLine(data.name)}${data.company ? ` (${oneLine(data.company)})` : ''}`,
        text: plainBody(data),
        html: htmlBody(data),
    };

    const ok = await send(env, { ...email, headers: { 'Reply-To': data.email } })
        // If the API rejects the custom Reply-To header, send without it.
        // The visitor's email address is always in the message body.
        || await send(env, email);

    return reply(wantsJson, ok ? 200 : 502, ok ? 'sent' : 'error');
}

async function send(env, payload) {
    try {
        const res = await fetch(
            `https://api.cloudflare.com/client/v4/accounts/${env.CF_ACCOUNT_ID}/email/sending/send`,
            {
                method: 'POST',
                headers: {
                    Authorization: `Bearer ${env.CF_EMAIL_API_TOKEN}`,
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify(payload),
            }
        );
        const body = await res.json().catch(() => null);
        if (res.ok && body && body.success) return true;
        console.error('Email Sending failed', res.status, JSON.stringify(body && body.errors));
        return false;
    } catch (err) {
        console.error('Email Sending request error', err);
        return false;
    }
}

function reply(wantsJson, status, result) {
    if (wantsJson) {
        return new Response(JSON.stringify({ result }), {
            status,
            headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
        });
    }
    // No-JavaScript fallback: return to the contact page with a status flag.
    return new Response(null, {
        status: 303,
        headers: { Location: `/contact?form=${result}#contact-form`, 'Cache-Control': 'no-store' },
    });
}

function isEmail(value) {
    return /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(value);
}

function oneLine(value) {
    return value.replace(/[\r\n]+/g, ' ').slice(0, 120);
}

function escapeHtml(value) {
    return value
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function plainBody(d) {
    return [
        'New inquiry from felicitycontract.com',
        '',
        `Name:    ${d.name}`,
        `Company: ${d.company || '—'}`,
        `Email:   ${d.email}`,
        `Phone:   ${d.phone || '—'}`,
        '',
        'Message:',
        d.message || '—',
    ].join('\n');
}

function htmlBody(d) {
    const row = (label, value) =>
        `<tr><td style="padding:4px 16px 4px 0;color:#6b1e1e;vertical-align:top;">${label}</td>` +
        `<td style="padding:4px 0;color:#000000;">${value}</td></tr>`;
    const email = escapeHtml(d.email);
    return (
        `<div style="font-family:Georgia,serif;font-size:15px;line-height:1.6;">` +
        `<p style="color:#8b1a1a;margin:0 0 12px;">New inquiry from felicitycontract.com</p>` +
        `<table style="border-collapse:collapse;">` +
        row('Name', escapeHtml(d.name)) +
        row('Company', escapeHtml(d.company) || '—') +
        row('Email', `<a href="mailto:${email}">${email}</a>`) +
        row('Phone', escapeHtml(d.phone) || '—') +
        `</table>` +
        `<p style="color:#6b1e1e;margin:16px 0 4px;">Message</p>` +
        `<p style="margin:0;white-space:pre-wrap;color:#000000;">${escapeHtml(d.message) || '—'}</p>` +
        `</div>`
    );
}
