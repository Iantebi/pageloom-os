/** Pure helpers of the owner's client list (no DOM, no imports), unit-tested. */
export const clientState = tn => ({
  active: tn.status === "active",
  frozen: tn.editingDisabled === true,
  sites: tn.sites.length,
  published: (tn.publishedSites ?? []).length,
});

export const inviteLink = (origin, token) => `${origin}/?invite=${encodeURIComponent(token)}`;
