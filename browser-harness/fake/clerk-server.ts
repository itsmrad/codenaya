const session = { userId: "user_alice", getToken: async () => "harness" };

export const auth = Object.assign(async () => session, { protect: async () => session });
