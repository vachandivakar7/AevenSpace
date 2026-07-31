/* Contact form.
   There is no backend: the form composes a mailto: addressed to us with every
   field pre-filled, and hands off to the visitor's email client. Ported
   unchanged from the inline script in the old contact.html. */
(function () {
  "use strict";
  var form = document.getElementById("contact-form");
  if (!form) return;

  form.addEventListener("submit", function (e) {
    e.preventDefault();

    var name = (document.getElementById("cf-name").value || "").trim();
    var email = (document.getElementById("cf-email").value || "").trim();
    var topic = document.getElementById("cf-topic").value || "General question";
    var message = (document.getElementById("cf-message").value || "").trim();

    if (!name || !email || !message) {
      var missing = form.querySelector("input:invalid, textarea:invalid") ||
        (!name && document.getElementById("cf-name")) ||
        (!email && document.getElementById("cf-email")) ||
        document.getElementById("cf-message");
      if (missing && missing.focus) missing.focus();
      return;
    }

    var subject = "[AevenSpace] " + topic + " — " + name;
    var body = "Name: " + name + "\n" +
               "Email: " + email + "\n" +
               "Topic: " + topic + "\n\n" +
               message + "\n";

    var status = document.getElementById("cf-status");
    if (status) status.classList.add("show");

    window.location.href = "mailto:aevenspace@gmail.com" +
      "?subject=" + encodeURIComponent(subject) +
      "&body=" + encodeURIComponent(body);
  });
})();
