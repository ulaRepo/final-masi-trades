const fs = require('fs/promises');

const DEFAULT_ZOHO_ENDPOINT = 'https://cpaas.zoho.com/v1.1/email';

function clean(value) {
  if (value == null) return '';

  return String(value)
    .trim()
    .replace(/^(['"])(.*)\1$/, '$2')
    .trim();
}

/**
 * Basic email syntax validation.
 *
 * This cannot confirm that a mailbox exists or that its domain
 * is verified inside Zoho.
 */
function isValidEmail(value) {
  if (typeof value !== 'string') return false;

  const email = value.trim();

  if (!email || email.length > 254 || /\s/.test(email)) {
    return false;
  }

  const parts = email.split('@');

  if (parts.length !== 2) return false;

  const [local, domain] = parts;

  if (
    !local ||
    local.length > 64 ||
    !domain ||
    domain.length > 253 ||
    local.startsWith('.') ||
    local.endsWith('.') ||
    local.includes('..')
  ) {
    return false;
  }

  if (!/^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+$/.test(local)) {
    return false;
  }

  const labels = domain.split('.');

  if (labels.length < 2) return false;

  return labels.every(
    (label) =>
      label.length > 0 &&
      label.length <= 63 &&
      /^[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?$/.test(label)
  );
}

/**
 * Mask an email address for safe logging.
 */
function maskEmail(email) {
  if (!email || typeof email !== 'string') {
    return '[missing email]';
  }

  const parts = email.split('@');

  if (parts.length !== 2) return '[invalid email]';

  const local = parts[0];
  const domain = parts[1];

  const maskedLocal =
    local.length <= 2
      ? `${local.charAt(0) || '*'}***`
      : `${local.slice(0, 2)}***`;

  return `${maskedLocal}@${domain}`;
}

/**
 * Get the Zoho configuration.
 *
 * ZOHO_EMAIL_API_URL is optional.
 * If omitted, the CPaaS endpoint is used.
 */
function getZohoConfig() {
  return {
    apiKey: clean(process.env.ZOHO_CPAAS_API_KEY),

    fromEmail: clean(
      process.env.ZOHO_FROM_EMAIL ||
      process.env.FROM_EMAIL ||
      process.env.EMAIL_USER ||
      'noreply@digital-topfigimairkets.com'
    ),

    fromName: clean(
      process.env.ZOHO_FROM_NAME ||
      process.env.FROM_NAME ||
      'Swift Capital'
    ),

    restBase: clean(
      process.env.ZOHO_EMAIL_API_URL ||
      DEFAULT_ZOHO_ENDPOINT
    ),
  };
}

/**
 * Return the authorization header without logging its value.
 *
 * The .env value can contain either the raw token or the complete
 * Zoho-enczapikey authorization value.
 */
function zohoAuthHeader(apiKey) {
  const key = clean(apiKey);

  if (!key) return null;

  if (/^Zoho-enczapikey\s+/i.test(key)) {
    return key;
  }

  return `Zoho-enczapikey ${key}`;
}

/**
 * Parse:
 *   Swift Capital <noreply@example.com>
 * or:
 *   noreply@example.com
 */
function parseFrom(from) {
  const config = getZohoConfig();

  if (!from) {
    return {
      email: config.fromEmail,
      name: config.fromName,
    };
  }

  const value = String(from).trim();

  const match = value.match(/^(.*?)\s*<([^>]+)>$/);

  if (match) {
    return {
      name: match[1].trim() || config.fromName,
      email: match[2].trim(),
    };
  }

  if (value.includes('@')) {
    return {
      email: value,
      name: config.fromName,
    };
  }

  return {
    email: config.fromEmail,
    name: value || config.fromName,
  };
}

function normalizeTo(to) {
  const values = Array.isArray(to) ? to : [to];

  return values
    .filter((value) => value != null)
    .flatMap((value) => {
      if (typeof value === 'string') {
        return value.split(',').map((item) => item.trim()).filter(Boolean);
      }

      if (typeof value === 'object' && value.address) {
        return [String(value.address).trim()];
      }

      return [String(value).trim()];
    })
    .filter(Boolean);
}

/**
 * Do not log API keys, Authorization headers, email bodies,
 * attachment contents, or full request payloads.
 */
function logSafeConfig() {
  const config = getZohoConfig();
  const rawKey = process.env.ZOHO_CPAAS_API_KEY;

  const keyPresent = Boolean(config.apiKey);

  console.info('[Zoho Debug] Configuration check:', {
    endpoint: config.restBase,
    endpointIsHttps: config.restBase.startsWith('https://'),
    apiKeyPresent: keyPresent,
    apiKeyLength: config.apiKey.length,
    apiKeyHasOuterWhitespace:
      typeof rawKey === 'string' && rawKey !== rawKey.trim(),
    apiKeyHasAuthorizationPrefix:
      /^Zoho-enczapikey\s+/i.test(config.apiKey),
    senderEmail: maskEmail(config.fromEmail),
    senderEmailSyntaxValid: isValidEmail(config.fromEmail),
    senderNamePresent: Boolean(config.fromName),
  });

  if (!keyPresent) {
    console.error(
      '[Zoho Debug] API KEY MISSING: Set ZOHO_CPAAS_API_KEY in your .env file.'
    );
  }

  if (keyPresent && config.apiKey.length < 20) {
    console.warn(
      '[Zoho Debug] API KEY WARNING: The configured value is unusually short. ' +
      'Check that you copied the complete Send Mail Token. The actual key was not printed.'
    );
  }

  if (!isValidEmail(config.fromEmail)) {
    console.error(
      '[Zoho Debug] INVALID SENDER EMAIL: ZOHO_FROM_EMAIL is not a valid email address.'
    );
  }

  if (!config.restBase.startsWith('https://')) {
    console.error(
      '[Zoho Debug] INVALID ENDPOINT: The Zoho REST endpoint must use HTTPS.'
    );
  }
}

/**
 * Encode an attachment for the REST API.
 */
async function encodeAttachment(attachment) {
  if (!attachment) return null;

  let content = attachment.content;

  if (content == null && attachment.path) {
    content = await fs.readFile(attachment.path);
  }

  if (Buffer.isBuffer(content)) {
    content = content.toString('base64');
  } else if (typeof content === 'string') {
    // Content supplied as a string is treated as raw content.
    content = Buffer.from(content).toString('base64');
  }

  if (!content) return null;

  return {
    name: String(
      attachment.filename ||
      attachment.name ||
      'attachment'
    ),

    content,

    mime_type: String(
      attachment.contentType ||
      attachment.type ||
      attachment.mimetype ||
      'application/octet-stream'
    ),
  };
}

/**
 * Interpret common HTTP errors without printing credentials.
 */
function diagnoseZohoHttpError(status, responseData) {
  const responseText = JSON.stringify(responseData || {})
    .slice(0, 1500);

  console.error('[Zoho Debug] REST API request failed:', {
    httpStatus: status,
    response: responseText,
  });

  if (status === 401) {
    console.error(
      '[Zoho Diagnosis] HTTP 401 AUTHENTICATION FAILED.\n' +
      'Check that ZOHO_CPAAS_API_KEY contains the actual Agent Send Mail Token.\n' +
      'Verify that the token belongs to the correct Zoho agent/data center.\n' +
      'Verify the Authorization header uses exactly one Zoho-enczapikey prefix.\n' +
      'A syntactically valid key is not necessarily an authentic key.'
    );
  } else if (status === 403) {
    console.error(
      '[Zoho Diagnosis] HTTP 403 ACCESS FORBIDDEN.\n' +
      'Check the token permissions, agent configuration, account status, ' +
      'and whether the selected API endpoint is supported for your account.'
    );
  } else if (status === 400 || status === 422) {
    console.error(
      '[Zoho Diagnosis] INVALID REQUEST.\n' +
      'Inspect the response above for an invalid sender, recipient, ' +
      'request payload, or attachment.'
    );
  } else if (status === 404) {
    console.error(
      '[Zoho Diagnosis] ENDPOINT NOT FOUND.\n' +
      'Verify the API URL and confirm that this endpoint belongs to your Zoho service.'
    );
  } else if (status === 429) {
    console.error(
      '[Zoho Diagnosis] RATE LIMIT EXCEEDED.\n' +
      'Check the account limits and avoid sending repeated requests.'
    );
  } else if (status >= 500) {
    console.error(
      '[Zoho Diagnosis] ZOHO SERVER ERROR.\n' +
      'Check the service status and try again later if appropriate.'
    );
  }
}

/**
 * Send a message directly through Zoho REST API.
 *
 * No queue and no automatic retries.
 */
async function sendViaZohoRest({
  toList,
  subject,
  html,
  text,
  fromEmail,
  fromName,
  apiKey,
  restBase,
  attachments,
}) {
  const auth = zohoAuthHeader(apiKey);

  if (!auth) {
    throw new Error(
      'ZOHO_CPAAS_API_KEY is missing. Check your .env file and restart Node.js.'
    );
  }

  if (typeof fetch !== 'function') {
    throw new Error(
      'Zoho REST email delivery requires Node.js 18 or newer.'
    );
  }

  if (!restBase.startsWith('https://')) {
    throw new Error('Zoho REST endpoint must use HTTPS.');
  }

  if (!isValidEmail(fromEmail)) {
    throw new Error(
      `Invalid sender email address: ${maskEmail(fromEmail)}`
    );
  }

  if (!Array.isArray(toList) || toList.length === 0) {
    throw new Error('No recipient email addresses were provided.');
  }

  const invalidRecipients = toList.filter(
    (address) => !isValidEmail(address)
  );

  if (invalidRecipients.length > 0) {
    console.error('[Zoho Debug] Invalid recipient address(es):', {
      recipients: invalidRecipients.map(maskEmail),
    });

    throw new Error(
      `Invalid recipient email address(es): ${invalidRecipients
        .map(maskEmail)
        .join(', ')}`
    );
  }

  console.info('[Zoho Debug] Preparing REST email request:', {
    endpoint: restBase,
    sender: maskEmail(fromEmail),
    recipients: toList.map(maskEmail),
    recipientCount: toList.length,
    subjectPresent: Boolean(subject),
    htmlPresent: Boolean(html),
    textPresent: Boolean(text),
    attachmentCount: Array.isArray(attachments)
      ? attachments.length
      : 0,
    authorizationSchemeValid:
      /^Zoho-enczapikey\s+\S+/i.test(auth),
    apiKeyExposed: false,
  });

  const payload = {
    from: {
      address: fromEmail,
      name: fromName,
    },

    to: toList.map((address) => ({
      email_address: {
        address,
        name: '',
      },
    })),

    subject,

    htmlbody: html || `<p>${subject}</p>`,
  };

  if (text) {
    payload.textbody = text;
  }

  if (Array.isArray(attachments) && attachments.length) {
    payload.attachments = (
      await Promise.all(attachments.map(encodeAttachment))
    ).filter(Boolean);
  }

  let response;

  try {
    response = await fetch(restBase, {
      method: 'POST',

      headers: {
        Authorization: auth,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },

      body: JSON.stringify(payload),
    });
  } catch (error) {
    console.error('[Zoho Debug] Network request failed:', {
      name: error.name,
      message: error.message,
      endpoint: restBase,
    });

    throw new Error(
      `Could not reach Zoho REST API: ${error.message}`
    );
  }

  const raw = await response.text();

  let data = null;

  try {
    data = raw ? JSON.parse(raw) : null;
  } catch (_) {
    data = {
      responseText: raw.slice(0, 1500),
    };
  }

  if (!response.ok) {
    diagnoseZohoHttpError(response.status, data);

    const providerMessage =
      data?.message ||
      data?.error?.message ||
      data?.error ||
      `Zoho email send failed (HTTP ${response.status})`;

    const error = new Error(
      `Zoho API HTTP ${response.status}: ${
        typeof providerMessage === 'string'
          ? providerMessage
          : JSON.stringify(providerMessage)
      }`
    );

    error.status = response.status;
    error.data = data;

    throw error;
  }

  console.info('[Zoho Debug] Zoho accepted the email request:', {
    httpStatus: response.status,
    messageId:
      data?.data?.[0]?.message_id ||
      data?.message_id ||
      data?.request_id ||
      null,
    recipientCount: toList.length,
  });

  return {
    id:
      data?.data?.[0]?.message_id ||
      data?.message_id ||
      data?.request_id,

    provider: 'zoho_rest',
    data,
  };
}

/**
 * Resend-compatible public interface:
 *
 * const { data, error } = await resend.emails.send({
 *   from,
 *   to,
 *   subject,
 *   html,
 * });
 *
 * The API call is awaited directly. There is no queue.
 */
async function send({
  from,
  to,
  subject,
  html,
  text,
  attachments,
}) {
  const config = getZohoConfig();

  const toList = normalizeTo(to);
  const subj = String(subject || '').trim();
  const bodyHtml = String(html || '');
  const bodyText = text == null ? undefined : String(text);

  const { email: fromEmail, name: fromName } = parseFrom(from);

  // Safe diagnostics only. Never print the token or email body.
  logSafeConfig();

  console.info('[Zoho Debug] New email request:', {
    sender: maskEmail(fromEmail),
    recipientCount: toList.length,
    recipients: toList.map(maskEmail),
    subjectPresent: Boolean(subj),
    htmlPresent: Boolean(bodyHtml),
    textPresent: Boolean(bodyText),
  });

  if (!toList.length) {
    const error = new Error(
      'Email not sent: recipient email address is missing.'
    );

    console.error('[Zoho Debug] Recipient validation failed:', {
      reason: 'No recipient provided',
    });

    return { data: null, error };
  }

  if (!subj) {
    const error = new Error(
      'Email not sent: subject is missing.'
    );

    console.error('[Zoho Debug] Subject validation failed.');

    return { data: null, error };
  }

  if (!config.apiKey) {
    const error = new Error(
      'Email not sent: ZOHO_CPAAS_API_KEY is missing.'
    );

    console.error(
      '[Zoho Debug] Request stopped before contacting Zoho because the API key is missing.'
    );

    return { data: null, error };
  }

  if (!isValidEmail(fromEmail)) {
    const error = new Error(
      `Email not sent: invalid sender email ${maskEmail(fromEmail)}.`
    );

    console.error('[Zoho Debug] Sender validation failed:', {
      sender: maskEmail(fromEmail),
    });

    return { data: null, error };
  }

  const invalidRecipients = toList.filter(
    (address) => !isValidEmail(address)
  );

  if (invalidRecipients.length) {
    const error = new Error(
      `Email not sent: invalid recipient address(es): ${
        invalidRecipients.map(maskEmail).join(', ')
      }`
    );

    console.error('[Zoho Debug] Recipient validation failed:', {
      invalidRecipients: invalidRecipients.map(maskEmail),
    });

    return { data: null, error };
  }

  try {
    const result = await sendViaZohoRest({
      toList,
      subject: subj,
      html: bodyHtml,
      text: bodyText,
      fromEmail,
      fromName,
      apiKey: config.apiKey,
      restBase: config.restBase,
      attachments: Array.isArray(attachments) ? attachments : [],
    });

    return {
      data: result,
      error: null,
    };
  } catch (error) {
    console.error('[Zoho Email Error]', {
      message: error.message,
      status: error.status || null,
      sender: maskEmail(fromEmail),
      recipients: toList.map(maskEmail),
      endpoint: config.restBase,
      // Intentionally do not log API key, Authorization header,
      // email body, or attachment content.
    });

    return {
      data: null,
      error,
    };
  }
}

const resend = {
  emails: {
    send,
  },
};

module.exports = resend;
module.exports.send = send;
module.exports.getZohoConfig = getZohoConfig;
module.exports.isValidEmail = isValidEmail;
module.exports.maskEmail = maskEmail;
module.exports.logSafeConfig = logSafeConfig;
