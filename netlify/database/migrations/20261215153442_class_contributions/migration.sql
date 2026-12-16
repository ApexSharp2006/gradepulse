CREATE TABLE "contributions" (
	"class_id" text,
	"browser" text,
	"basis" text NOT NULL,
	"score" double precision NOT NULL,
	"mode" text NOT NULL,
	CONSTRAINT "contributions_pkey" PRIMARY KEY("class_id","browser"),
	CONSTRAINT "score_out_of_100" CHECK ("score" >= 0 AND "score" <= 100)
);
