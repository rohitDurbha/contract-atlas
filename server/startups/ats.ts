// The job board kinds Nautilus reads. This module imports nothing, so the
// source list (server/sources.ts) can check board entries while the readers
// and the modules they depend on are still loading.
// 'site' is a company's own careers page that lists each opening as a link
// to its own page there. It is only found by reading a careers page, so it
// stays out of ATS_LIST and can never be named for an added contract source.
// 'yc' is a company's jobs page on Y Combinator's company directory, which
// only startups list, so it stays out of ATS_LIST for the same reason.
// 'workday' is a Workday career site, named "{host}/{tenant}/{site}" (see
// server/workday.ts).
export type Ats = 'ashby' | 'greenhouse' | 'lever' | 'workable' | 'gem' | 'teamtailor' | 'rippling' | 'recruitee' | 'manatal' | 'comeet' | 'workday' | 'site' | 'yc';
export const ATS_LIST: Ats[] =['ashby', 'greenhouse', 'lever', 'workable', 'gem', 'teamtailor', 'rippling', 'recruitee', 'manatal', 'comeet', 'workday'];
