// Only unlocked personal records may supply a value to another surface.
// Older records can omit optional flags. Never coerce a string, number or
// unexpected container into permission to disclose a protected field.
export function personalAccess(item) {
  return !!item && typeof item==='object' && !Array.isArray(item) &&
    item.deletedDate==null && item.organizationId==null &&
    (item.collectionIds==null || (Array.isArray(item.collectionIds) && item.collectionIds.length===0)) &&
    (item.reprompt===undefined || item.reprompt===0) &&
    (item.viewPassword===undefined || item.viewPassword===true) &&
    (item.organizationUseTotp===undefined || item.organizationUseTotp===false)
}
