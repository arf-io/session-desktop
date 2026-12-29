abi <abi/4.0>,
include <tunables/global>

# electron-builder's own profile, but it holds for the launcher and for the program behind it
profile "${executable}" "/opt/${sanitizedProductName}/${executable}{,-bin}" flags=(unconfined) {
  userns,

  # Site-specific additions and overrides. See local/README for details.
  include if exists <local/${executable}>
}
