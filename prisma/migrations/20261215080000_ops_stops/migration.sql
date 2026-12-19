-- F21–F23: gas / meal / rest stops as time placeholders (no geography).
-- Also set RallyBonuses.LayoverMinutes default to 5 (edit UI hidden in app).

BEGIN TRY

BEGIN TRAN;

CREATE TABLE [dbo].[RallyStop] (
    [StopId] INT NOT NULL IDENTITY(1,1),
    [Leg] INT NOT NULL,
    [StopType] VARCHAR(10) NOT NULL,
    [Ordinal] INT NOT NULL,
    [DwellMinutes] INT NOT NULL,
    [Visited] BIT NOT NULL CONSTRAINT [DF_RallyStop_Visited] DEFAULT 0,
    [ScheduledMinutes] INT NULL,
    CONSTRAINT [PK_RallyStop] PRIMARY KEY CLUSTERED ([StopId])
);

CREATE NONCLUSTERED INDEX [IX_RallyStop_Leg_Ordinal]
ON [dbo].[RallyStop] ([Leg], [Ordinal]);

DECLARE @layoverDf sysname;
SELECT @layoverDf = dc.name
FROM sys.default_constraints dc
INNER JOIN sys.columns c
  ON c.default_object_id = dc.object_id
WHERE dc.parent_object_id = OBJECT_ID(N'dbo.RallyBonuses')
  AND c.name = N'LayoverMinutes';

IF @layoverDf IS NOT NULL
  EXEC(N'ALTER TABLE [dbo].[RallyBonuses] DROP CONSTRAINT [' + @layoverDf + N']');

ALTER TABLE [dbo].[RallyBonuses]
  ADD CONSTRAINT [DF_RallyBonuses_LayoverMinutes] DEFAULT 5 FOR [LayoverMinutes];

COMMIT TRAN;

END TRY
BEGIN CATCH
    IF @@TRANCOUNT > 0 ROLLBACK TRAN;
    THROW;
END CATCH
