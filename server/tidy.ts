import type { Database } from './database.js';
import { jobCountry, jobLocation } from './country.js';
import { payTerms } from './pay-terms.js';

// A role that a refresh does not read again, because it left its board within
// the grace period or its source failed, keeps the fields it was saved with.
// This applies today's pay and country rules (the country is read from the
// title and the location) to those rows, so a correction reaches the whole
// feed at once. Returns how many rows changed.
export async function tidyStoredJobs(db: Database): Promise<number> {
  const rows = (await db.prepare('SELECT id,title,location,country,pay_min,pay_max,data FROM jobs WHERE active=1').all<any>()).results;
  const writes = [];
  for (const row of rows) {
    const job = JSON.parse(row.data);
    const pay = payTerms(row.pay_min, row.pay_max, job.payPeriod, job.currency);
    const country = jobCountry(row.country, row.location, row.country, row.title);
    const location = jobLocation(row.location, row.title);
    if (pay.min === row.pay_min && pay.max === row.pay_max && pay.period === (job.payPeriod ?? null) && country === row.country && location === row.location) continue;
    const data = JSON.stringify({ ...job, country, location, payMin: pay.min, payMax: pay.max, payPeriod: pay.period });
    writes.push(db.prepare('UPDATE jobs SET country=?,location=?,pay_min=?,pay_max=?,data=? WHERE id=?').bind(country, location, pay.min, pay.max, data, row.id));
  }
  if (writes.length) await db.batch(writes);
  return writes.length;
}
