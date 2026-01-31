import passport from "passport";
import { Strategy as SpotifyStrategy } from "passport-spotify";
import express from "express";
import dotenv from "dotenv";
import { openDb } from "./db";
import type { Request, Response } from "express";
import type { VerifyCallback } from "passport-spotify";
import type { Profile } from "passport-spotify";

dotenv.config();
console.log('SPOTIFY_REDIRECT_URI from env:', process.env.SPOTIFY_REDIRECT_URI);

passport.serializeUser((user: any, done: (err: any, user: any) => void) => {
  done(null, user);
});

passport.deserializeUser((obj: any, done: (err: any, user: any) => void) => {
  done(null, obj);
});

passport.use(
  new SpotifyStrategy(
    {
      clientID: process.env.SPOTIFY_CLIENT_ID!,
      clientSecret: process.env.SPOTIFY_CLIENT_SECRET!,
      callbackURL: process.env.SPOTIFY_REDIRECT_URI!,
    },
    async (
      accessToken: string,
      refreshToken: string,
      expires_in: number,
      profile: Profile,
      done: VerifyCallback
    ) => {
      try {
        const db = await openDb();
        // Upsert user
        await db.run(
          `INSERT INTO users (spotify_id, display_name, access_token, refresh_token)
           VALUES (?, ?, ?, ?)
           ON CONFLICT(spotify_id) DO UPDATE SET
             display_name=excluded.display_name,
             access_token=excluded.access_token,
             refresh_token=excluded.refresh_token`,
          [profile.id, profile.displayName, accessToken, refreshToken]
        );
        await db.close();
        return done(null, { id: profile.id, displayName: profile.displayName });
      } catch (err: any) {
        return done(err as Error);
      }
    }
  )
);

export function setupAuth(app: express.Express) {
  app.use(passport.initialize());

  app.get("/auth/spotify",
    passport.authenticate("spotify", {
      scope: [
        "user-read-email",
        "user-read-private",
        "playlist-read-private",
        "playlist-modify-public",
        "playlist-modify-private",
        "user-library-read",
        "user-library-modify",
        "user-top-read",
        "user-read-recently-played",
        "user-follow-read",
      ]
    })
  );

  app.get(
    "/auth/spotify/callback",
    passport.authenticate("spotify", { failureRedirect: "/" }),
    (req: Request, res: Response) => {
      // On success, redirect to frontend with success parameter
      res.redirect(`${process.env.FRONTEND_URL || 'http://localhost:5173'}?auth_success=true`);
    }
  );
}