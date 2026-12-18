export function sightingGallery(visits, urlsForVisit) {
  return visits.flatMap(visit =>
    [...new Set(urlsForVisit(visit).filter(Boolean))].map(url => ({ visit, url }))
  );
}

export function movementLogGallery(groups, urlsForVisit, selected) {
  const seen = new Set(selected?.url ? [selected.url] : []);
  return groups.flatMap(({ employeeKey, sightings }) => sightings.flatMap(visit => {
    const isSelected = selected?.employeeKey === employeeKey && selected.visitId === visit.visitId;
    const url = isSelected ? selected.url : urlsForVisit(visit).find(candidate => candidate && !seen.has(candidate));
    if (!url) return [];
    seen.add(url);
    return [{ employeeKey, visit, url }];
  }));
}
