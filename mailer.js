const nodemailer = require("nodemailer");

let transporter = null;

function configured() {
  return Boolean(process.env.GMAIL_USER && process.env.GMAIL_APP_PASSWORD);
}

function getTransporter() {
  if (!transporter) {
    transporter = nodemailer.createTransport({
      service: "gmail",
      auth: {
        user: process.env.GMAIL_USER,
        pass: process.env.GMAIL_APP_PASSWORD.replace(/\s+/g, "")
      }
    });
  }
  return transporter;
}

async function sendVerificationCode(to, code) {
  await getTransporter().sendMail({
    from: '"90Live" <' + process.env.GMAIL_USER + ">",
    to,
    subject: "Your 90Live verification code: " + code,
    text:
      "Your 90Live verification code is " + code + ".\n\n" +
      "It works for 10 minutes. If you did not try to sign up, you can ignore this email.",
    html:
      '<div style="font-family:Arial,sans-serif;max-width:420px;margin:auto;padding:24px;">' +
      '<h2 style="margin:0 0 8px;">90Live</h2>' +
      '<p style="color:#444;">Your verification code is:</p>' +
      '<p style="font-size:34px;font-weight:700;letter-spacing:8px;margin:12px 0;">' + code + "</p>" +
      '<p style="color:#666;font-size:13px;">It works for 10 minutes. If you did not try to sign up, you can ignore this email.</p>' +
      "</div>"
  });
}

module.exports = { configured, sendVerificationCode };