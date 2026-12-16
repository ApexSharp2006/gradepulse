# GradePulse

GradePulse lets VIT students view their theory marks and compare totals with classmates.

## Code of Conduct

Please read [our Code of Conduct](CODE_OF_CONDUCT.md) before participating.

## License

GradePulse is available under the [MIT License](LICENSE).

## Privacy

No account or sign-in is required. Pasted marks stay in the browser. Class comparisons use a random browser identifier; the server stores only its one-way hash with the validated class total. The identifier is not linked to an email address.

## Mark validation

Class comparisons are accepted only when the submission contains an assessment breakdown. The server validates each assessment's score, maximum mark and weightage, rejects impossible values and all-zero submissions, checks any supplied weighted marks, and verifies that a reported total matches the assessment components. A zero in an individual assessment is allowed because it can be a genuine mark.

These checks catch inconsistent or obviously invalid submissions; they do not prove that pasted marks came from VTOP. The site does not currently verify marks against a VTOP API or official record.

## Netlify setup required

1. Create or link a Netlify site for this project.
2. Enable **Netlify Database** for the site. Netlify applies the migrations in `netlify/database/migrations` during deployment.
3. Deploy the project. Netlify serves the static app and `/api/class-results` function.

Grade calculations work without network access. Class comparisons need the Netlify function and database; submissions are validated on the server but are not verified against VTOP.

## Pasting marks

Copy the table from your VTOP Marks page, including the course details and headers. Paste it into the grade overview and select **View grades**, then click a subject to open its page. Labs, soft skills, projects and non-graded courses are left out.

The pasted table stays in the browser. The server stores the class number, validated score, comparison key, and a pseudonymous browser identifier.

## Running locally

Run `npm install`, then `npm run build`. Use Netlify Dev for the site and functions.
