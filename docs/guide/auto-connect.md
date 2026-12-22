# Connect an organization with auto-connect

Auto-connect lets the members of an organization read a private repository through an AI app without each of them signing in here, and without each of them holding an account at the git host.
The app presents an identity assertion, which an issuer your organization controls signs for the member who is asking, and the deployment answers with a token that reads the repository as you, the person who set it up.
This page is for that person, the administrator; the contract is in [permissions](../specs/permissions.md#auto-connect).

## Before you start

- **A deployment where people sign in.**
  The hosted service is one; a deployment of your own is one once it is configured for signing in ([self-hosting](../../deploy/README.md)).
- **A repository that is not public and that you administer at the git host.**
  Sign in with the account of the git host that administers it: only an administrator of the repository can make an auto-connect for it, turn it on, add an issuer or approve express setup, and the deployment asks the git host every time.
  A deployment whose git host does not say who administers a repository lets nobody set auto-connect up.
  A public repository needs none of this: anyone reads it.
- **An AI app that offers auto-connect** for your organization, and the rights to set it up there.
- **Know what you allow.**
  Every member the issuer vouches for reads the repository through apps with your access, and the deployment asks the git host as you on every request.
  When you lose access to the repository, or stop administering it, so does everyone reading through you.
  Nobody else here sees your setup, and nobody can change it but you.

## Set it up from the app

Where the app's auto-connect setup offers to connect with one approval (express setup):

1. Add the repository's address to the app as a connector of the organization: `https://<deployment>/gh/<owner>/<repo>`, as the repository's page shows it.
2. In the app's auto-connect setup, choose to connect.
   A consent page of the deployment opens: sign in, if you are not, with the account that administers the repository.
3. Read what the page says and allow it.
   The issuer the app sends becomes the one issuer your auto-connect for the repository trusts, auto-connect is turned on, and the app is given its tenant ID.
4. Test the connection in the app.

Running the setup again with another issuer replaces the issuer it trusts.
To trust several, add the others on your account pages.

## Set it up on your account pages

1. Open your account, then **Auto-connect**.
   Choose the repository and make an auto-connect for it.
   It is made turned off.
2. Add the issuer URL the app or your identity provider gives you, exactly as it is given, path included: an `https` URL.
   The deployment reads the issuer's discovery document at once, so a URL with a typing error is refused while you are there.
3. Where the app or the identity provider has a field for a tenant ID, copy the tenant ID shown there.
4. Turn it on.
5. Test the connection in the app.

## What members get, and how it ends

- **Members read through the app**, at the address the app connects to, with your access.
  A token lasts as long as the deployment's access tokens do, an hour unless its operator says otherwise, and the app gets the next one by itself.
- **One issuer, one repository, one person.**
  An issuer is trusted at most once per repository.
  A repository with several administrators can have an auto-connect from each of them, and whoever trusts an issuer first is the one its members read as: when another administrator of the same repository trusts it already, adding it is refused as in use (`409`), on your account pages and in express setup alike.
  They remove it from theirs for you to add it.
  The same issuer may be trusted for several of your repositories; the app then tells them apart by the tenant ID, or by the address it connects to.
- **It ends at once** when you turn it off, remove the issuer or remove the auto-connect: the tokens issued through it stop reading at their next request.
- **When you stop administering the repository** at the git host, no member is given a new token from then on, and the tokens issued already read until they end.
  **When you can no longer open it at all**, those tokens stop reading as well, within the time the deployment believes the git host's answer about who can see a repository: a minute, unless its operator set another (`PERMISSION_TTL_SECONDS`, [permissions](../specs/permissions.md#the-permission-check)).
- **A member the issuer stops vouching for** keeps reading until their token ends.

When the app's connection test fails, it shows what the deployment answered:

| The answer | What to do |
|---|---|
| `invalid_grant`: *The assertion is not valid here.* | The issuer the app sends is not one an auto-connect here trusts exactly, or several of your repositories trust it and the assertion names none of them with its tenant ID or the address, or the issuer's keys could not be read. Compare the issuer URL character by character, and set the tenant ID. |
| `invalid_grant`: *Auto-connect is turned off for this repository.* | Turn it on, on your account pages. |
| `invalid_grant` naming a tenant | The issuer names a tenant of its own in its assertions: enter your organization's tenant with the issuer, or check the one entered. See [an issuer several organizations share](#an-identity-providers-issuer). |
| `invalid_grant` naming `aud` or `client_id` | The identity provider's connection to the deployment names another authorization server or another client: see [an identity provider's issuer](#an-identity-providers-issuer). |
| `invalid_target` | The connector's address is not an address of the repository the auto-connect is for. |
| `access_denied` | The person who set up auto-connect no longer administers the repository at the git host, or cannot open it. They regain it, or another administrator sets it up. |

## Assertions the app issues

The app signs the assertion itself, under an issuer URL of your organization in the app: `https://identity.anthropic.com/issuers/<issuer-id>`.
Your organization needs no single sign-on and no identity provider for it.

- **Express setup** takes such an issuer, and no other.
- **On your account pages**, copy the issuer URL that the app's auto-connect setup shows, and enter the tenant ID in its tenant ID field.

## An identity provider's issuer

Your identity provider signs the assertion under its own issuer URL, for a member who signed in to the app through your organization's single sign-on.

- **In the identity provider**, set up the app's access to the deployment with this deployment's authorization server as the audience, `https://<deployment>/oauth`, and the client the app presents to it.
  For an app that identifies itself with a client metadata document, the client ID is that document's URL: `https://claude.ai/oauth/mcp-oauth-client-metadata` for the app this page describes.
  Where the identity provider has a field for a tenant ID, enter the tenant ID from your account pages.
- **On your account pages**, add the identity provider's issuer URL, exactly as the provider publishes it.
  Its discovery document must be at `<issuer>/.well-known/openid-configuration` and name that issuer exactly.
- **An issuer several organizations share.**
  Some identity providers sign for many organizations under one issuer URL and name the organization in each assertion's `tenant` claim.
  Enter your organization's tenant there with the issuer: assertions that name another tenant, or none, are then refused.
  Left empty, an issuer takes no assertion that names a tenant, so that a shared issuer never lets the provider's other organizations in.
  To change the tenant, remove the issuer and add it again.
- **Express setup** does not take an identity provider's issuer: add it on your account pages.
