// Let a GlobeTrek account log in to the admin app and manage contracts, or take that away.
//
//   npm run admin -- <email>            grant admin access
//   npm run admin -- <email> --remove   remove it
//
// The person must already have an account on the booking site. Access changes on their next page load.
import { q } from "./db.js";
import { logActivity } from "./activity.js";

const args = process.argv.slice(2);
const remove = args.includes("--remove");
const email = args.find((a) => !a.startsWith("--"))?.trim().toLowerCase();

if (!email) {
  console.error("Usage: npm run admin -- <email> [--remove]");
  process.exit(1);
}

const user = q.userByEmail.get(email);
if (!user) {
  console.error(`No GlobeTrek account uses ${email}. Sign up on the booking site first, then run this again.`);
  process.exit(1);
}

q.setAdmin.run(remove ? 0 : 1, user.id);
logActivity(user, remove ? "admin_removed" : "admin_granted", {
  role: "admin",
  details: `${remove ? "Removed" : "Granted"} from the command line (npm run admin)`,
});
console.log(
  remove
    ? `${user.first_name} ${user.last_name} <${user.email}> is no longer an admin.`
    : `${user.first_name} ${user.last_name} <${user.email}> is now an admin and can log in to the admin app.`
);
