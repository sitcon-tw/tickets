const now = new Date(0).toISOString();

/** What `/api/auth/get-session` answers when this user is signed in */
export const sessionOf = (userId: string) => ({
	user: { id: userId, createdAt: now, updatedAt: now, email: `${userId}@example.com`, emailVerified: true, name: userId },
	session: { id: "session-id", createdAt: now, updatedAt: now, userId, expiresAt: now, token: "token" }
});
