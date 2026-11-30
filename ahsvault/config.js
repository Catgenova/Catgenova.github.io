// AH Vault settings. Both values are public (they're visible to any visitor
// anyway); the Worker is what keeps the vault private.
window.AHSVAULT_CONFIG = {
  // The Worker's address, no trailing slash, e.g. "https://ahsvault.perecatgenova.workers.dev"
  api: "https://ahsvault.perecatgenova.workers.dev",
  // Google Cloud > APIs & Services > Credentials > the OAuth Web client's id
  // (the same value as the Worker's GOOGLE_CLIENT_ID)
  googleClientId: "562996372192-t90saelcqa7hufb6cqfb3eagqmeq7pst.apps.googleusercontent.com",
};
