// Open links to other sites in a new tab. document$ fires on every page load in Material for MkDocs.
document$.subscribe(function () {
  document.querySelectorAll("a[href]").forEach(function (link) {
    if (link.hostname && link.hostname !== window.location.hostname) {
      link.target = "_blank";
      link.rel = "noopener noreferrer";
    }
  });
});
